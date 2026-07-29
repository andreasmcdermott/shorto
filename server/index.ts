import { boolean, capsule, endpoint, id, json, mutation, query, string, table } from "lakebed/server";
import {
  cleanName,
  cleanQuestion,
  cleanTitle,
  isValidParticipantKey,
  isValidSlug,
  randomSlug,
  type EventPayload,
  type EventSummary,
  type QuestionView
} from "../shared/qa";

type AuthLike = {
  isAuthenticated: boolean;
  userId: string;
};

/**
 * Identity used for vote de-duplication and delete/close permissions.
 *
 * Signed-in visitors are keyed on their immutable Lakebed user id. Signed-out
 * visitors are keyed on a per-browser participant token, because every guest
 * shares the same server-side guest user id. The token is a convenience key,
 * never a security boundary, which is why events themselves are public to
 * anyone holding the link.
 */
function resolveKey(auth: AuthLike, participantKey: unknown): string {
  if (auth.isAuthenticated) {
    return auth.userId;
  }

  const candidate = typeof participantKey === "string" ? participantKey : "";
  return isValidParticipantKey(candidate) ? `anon:${candidate}` : "";
}

function normalizeSlug(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export default capsule({
  name: "shorto",

  schema: {
    events: table({
      title: string(),
      slug: string(),
      creatorKey: string(),
      closed: boolean().default(false)
    })
      .index("by_slug", ["slug"])
      .index("by_creator", ["creatorKey"]),

    questions: table({
      eventId: id("events"),
      body: string(),
      authorName: string().default(""),
      authorKey: string()
    }).index("by_event", ["eventId"]),

    votes: table({
      eventId: id("events"),
      questionId: id("questions"),
      voterKey: string()
    })
      .index("by_event", ["eventId"])
      .index("by_question", ["questionId"])
      .index("by_question_voter", ["questionId", "voterKey"])
  },

  queries: {
    /** Public event view: anyone with the link can read it. */
    event: query(async (ctx, args: { slug?: string; participantKey?: string }) => {
      const slug = normalizeSlug(args?.slug);
      if (!isValidSlug(slug)) {
        return null;
      }

      const event = await ctx.db.events.withIndex("by_slug", (q) => q.eq("slug", slug)).first();
      if (!event) {
        return null;
      }

      const viewerKey = resolveKey(ctx.auth, args?.participantKey);
      const questions = await ctx.db.questions
        .withIndex("by_event", (q) => q.eq("eventId", event.id))
        .order("desc")
        .collect();
      const votes = await ctx.db.votes.withIndex("by_event", (q) => q.eq("eventId", event.id)).collect();

      const voteCounts = new Map<string, number>();
      const viewerVotes = new Set<string>();
      for (const vote of votes) {
        voteCounts.set(vote.questionId, (voteCounts.get(vote.questionId) ?? 0) + 1);
        if (viewerKey && vote.voterKey === viewerKey) {
          viewerVotes.add(vote.questionId);
        }
      }

      const isOwner = Boolean(viewerKey) && event.creatorKey === viewerKey;
      const questionViews: QuestionView[] = questions.map((question) => ({
        id: question.id,
        body: question.body,
        authorName: question.authorName,
        votes: voteCounts.get(question.id) ?? 0,
        votedByViewer: viewerVotes.has(question.id),
        canDelete: isOwner || (Boolean(viewerKey) && question.authorKey === viewerKey),
        createdAt: question.createdAt
      }));

      const payload: EventPayload = {
        event: {
          id: event.id,
          title: event.title,
          slug: event.slug,
          closed: event.closed,
          createdAt: event.createdAt
        },
        isOwner,
        questions: questionViews
      };

      return payload;
    }),

    /** Events created from this browser / account, so links are not lost. */
    myEvents: query(async (ctx, args: { participantKey?: string }) => {
      const viewerKey = resolveKey(ctx.auth, args?.participantKey);
      if (!viewerKey) {
        return [] as EventSummary[];
      }

      const events = await ctx.db.events
        .withIndex("by_creator", (q) => q.eq("creatorKey", viewerKey))
        .order("desc")
        .take(50);

      const summaries: EventSummary[] = [];
      for (const event of events) {
        const questions = await ctx.db.questions
          .withIndex("by_event", (q) => q.eq("eventId", event.id))
          .collect();

        summaries.push({
          id: event.id,
          title: event.title,
          slug: event.slug,
          closed: event.closed,
          questionCount: questions.length,
          createdAt: event.createdAt
        });
      }

      return summaries;
    })
  },

  mutations: {
    createEvent: mutation(async (ctx, title: string, participantKey: string) => {
      const cleanedTitle = cleanTitle(String(title ?? ""));
      const creatorKey = resolveKey(ctx.auth, participantKey);
      if (!cleanedTitle || !creatorKey) {
        return null;
      }

      let slug = "";
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const candidate = randomSlug(10);
        const existing = await ctx.db.events
          .withIndex("by_slug", (q) => q.eq("slug", candidate))
          .first();
        if (!existing) {
          slug = candidate;
          break;
        }
      }

      if (!slug) {
        return null;
      }

      await ctx.db.events.insert({ title: cleanedTitle, slug, creatorKey });
      ctx.log.info("event created", { slug });

      return { slug };
    }),

    askQuestion: mutation(async (ctx, slug: string, body: string, authorName: string, participantKey: string) => {
      const normalizedSlug = normalizeSlug(slug);
      const cleanedBody = cleanQuestion(String(body ?? ""));
      if (!isValidSlug(normalizedSlug) || !cleanedBody) {
        return null;
      }

      const event = await ctx.db.events
        .withIndex("by_slug", (q) => q.eq("slug", normalizedSlug))
        .first();
      if (!event || event.closed) {
        return null;
      }

      const authorKey = resolveKey(ctx.auth, participantKey);
      const cleanedName = cleanName(String(authorName ?? ""));

      const question = await ctx.db.questions.insert({
        eventId: event.id,
        body: cleanedBody,
        authorName: cleanedName,
        authorKey
      });

      return { id: question.id };
    }),

    toggleVote: mutation(async (ctx, questionId: string, participantKey: string) => {
      const voterKey = resolveKey(ctx.auth, participantKey);
      if (!voterKey) {
        return null;
      }

      const question = await ctx.db.questions.get(String(questionId ?? ""));
      if (!question) {
        return null;
      }

      const event = await ctx.db.events.get(question.eventId);
      if (!event || event.closed) {
        return null;
      }

      const existing = await ctx.db.votes
        .withIndex("by_question_voter", (q) => q.eq("questionId", question.id).eq("voterKey", voterKey))
        .first();

      if (existing) {
        await ctx.db.votes.delete(existing.id);
        return { voted: false };
      }

      await ctx.db.votes.insert({ eventId: question.eventId, questionId: question.id, voterKey });
      return { voted: true };
    }),

    deleteQuestion: mutation(async (ctx, questionId: string, participantKey: string) => {
      const requesterKey = resolveKey(ctx.auth, participantKey);
      if (!requesterKey) {
        return null;
      }

      const question = await ctx.db.questions.get(String(questionId ?? ""));
      if (!question) {
        return null;
      }

      const event = await ctx.db.events.get(question.eventId);
      const isOwner = Boolean(event) && event.creatorKey === requesterKey;
      if (!isOwner && question.authorKey !== requesterKey) {
        return null;
      }

      const votes = await ctx.db.votes
        .withIndex("by_question", (q) => q.eq("questionId", question.id))
        .collect();
      for (const vote of votes) {
        await ctx.db.votes.delete(vote.id);
      }

      await ctx.db.questions.delete(question.id);
      return { deleted: true };
    }),

    setEventClosed: mutation(async (ctx, eventId: string, closed: boolean, participantKey: string) => {
      const requesterKey = resolveKey(ctx.auth, participantKey);
      if (!requesterKey) {
        return null;
      }

      const event = await ctx.db.events.get(String(eventId ?? ""));
      if (!event || event.creatorKey !== requesterKey) {
        return null;
      }

      await ctx.db.events.update(event.id, { closed: Boolean(closed) });
      return { closed: Boolean(closed) };
    })
  },

  endpoints: {
    status: endpoint({ method: "GET", path: "/api/status" }, () => json({ ok: true, app: "shorto" }))
  }
});
