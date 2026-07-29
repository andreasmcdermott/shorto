import { boolean, capsule, endpoint, id, json, mutation, query, string, table } from "lakebed/server";
import {
  cleanComment,
  cleanName,
  cleanQuestion,
  cleanTitle,
  isValidParticipantKey,
  isValidSlug,
  randomSlug,
  type CommentView,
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

    comments: table({
      eventId: id("events"),
      questionId: id("questions"),
      body: string(),
      authorName: string().default(""),
      authorKey: string(),
      isAnswer: boolean().default(false)
    })
      .index("by_event", ["eventId"])
      .index("by_question", ["questionId"]),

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
      const comments = await ctx.db.comments.withIndex("by_event", (q) => q.eq("eventId", event.id)).collect();

      const voteCounts = new Map<string, number>();
      const viewerVotes = new Set<string>();
      for (const vote of votes) {
        voteCounts.set(vote.questionId, (voteCounts.get(vote.questionId) ?? 0) + 1);
        if (viewerKey && vote.voterKey === viewerKey) {
          viewerVotes.add(vote.questionId);
        }
      }

      const isOwner = Boolean(viewerKey) && event.creatorKey === viewerKey;

      const commentsByQuestion = new Map<string, CommentView[]>();
      const sortedComments = [...comments].sort((left, right) =>
        left.createdAt === right.createdAt ? left.id.localeCompare(right.id) : left.createdAt.localeCompare(right.createdAt)
      );
      for (const comment of sortedComments) {
        const thread = commentsByQuestion.get(comment.questionId) ?? [];
        thread.push({
          id: comment.id,
          body: comment.body,
          authorName: comment.authorName,
          isAnswer: comment.isAnswer,
          canDelete: isOwner || (Boolean(viewerKey) && comment.authorKey === viewerKey),
          createdAt: comment.createdAt
        });
        commentsByQuestion.set(comment.questionId, thread);
      }

      const questionViews: QuestionView[] = questions.map((question) => {
        const thread = commentsByQuestion.get(question.id) ?? [];
        return {
          id: question.id,
          body: question.body,
          authorName: question.authorName,
          votes: voteCounts.get(question.id) ?? 0,
          votedByViewer: viewerVotes.has(question.id),
          canDelete: isOwner || (Boolean(viewerKey) && question.authorKey === viewerKey),
          answered: thread.some((comment) => comment.isAnswer),
          comments: thread,
          createdAt: question.createdAt
        };
      });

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

    /** Events created by the signed-in account, so links are never lost. */
    myEvents: query(async (ctx) => {
      if (!ctx.auth.isAuthenticated) {
        return [] as EventSummary[];
      }

      const events = await ctx.db.events
        .withIndex("by_creator", (q) => q.eq("creatorKey", ctx.auth.userId))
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
    /**
     * Creating an event requires a signed-in account: ownership must survive a
     * cleared browser, a second device, and signing in or out. Everything the
     * audience does stays anonymous and keyed on a per-browser token.
     */
    createEvent: mutation(async (ctx, title: string) => {
      if (!ctx.auth.isAuthenticated) {
        return null;
      }

      const cleanedTitle = cleanTitle(String(title ?? ""));
      if (!cleanedTitle) {
        return null;
      }

      const creatorKey = ctx.auth.userId;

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
      ctx.log.info("event created", { slug, owner: creatorKey });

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

    /**
     * A closed event is frozen for the audience but still writable by its owner,
     * so leftover questions can be answered in writing after the meeting.
     */
    addComment: mutation(async (ctx, questionId: string, body: string, authorName: string, participantKey: string) => {
      const cleanedBody = cleanComment(String(body ?? ""));
      if (!cleanedBody) {
        return null;
      }

      const question = await ctx.db.questions.get(String(questionId ?? ""));
      if (!question) {
        return null;
      }

      const event = await ctx.db.events.get(question.eventId);
      if (!event) {
        return null;
      }

      const authorKey = resolveKey(ctx.auth, participantKey);
      const isOwner = Boolean(authorKey) && event.creatorKey === authorKey;
      if (event.closed && !isOwner) {
        return null;
      }

      const comment = await ctx.db.comments.insert({
        eventId: question.eventId,
        questionId: question.id,
        body: cleanedBody,
        authorName: cleanName(String(authorName ?? "")),
        authorKey
      });

      return { id: comment.id };
    }),

    /**
     * Only the event owner can promote a comment to the accepted answer, and it
     * deliberately keeps working after the event is closed.
     */
    setAnswer: mutation(async (ctx, commentId: string, isAnswer: boolean, participantKey: string) => {
      const requesterKey = resolveKey(ctx.auth, participantKey);
      if (!requesterKey) {
        return null;
      }

      const comment = await ctx.db.comments.get(String(commentId ?? ""));
      if (!comment) {
        return null;
      }

      const event = await ctx.db.events.get(comment.eventId);
      if (!event || event.creatorKey !== requesterKey) {
        return null;
      }

      const accepted = Boolean(isAnswer);
      if (accepted) {
        const siblings = await ctx.db.comments
          .withIndex("by_question", (q) => q.eq("questionId", comment.questionId))
          .collect();
        for (const sibling of siblings) {
          if (sibling.id !== comment.id && sibling.isAnswer) {
            await ctx.db.comments.update(sibling.id, { isAnswer: false });
          }
        }
      }

      await ctx.db.comments.update(comment.id, { isAnswer: accepted });
      return { isAnswer: accepted };
    }),

    deleteComment: mutation(async (ctx, commentId: string, participantKey: string) => {
      const requesterKey = resolveKey(ctx.auth, participantKey);
      if (!requesterKey) {
        return null;
      }

      const comment = await ctx.db.comments.get(String(commentId ?? ""));
      if (!comment) {
        return null;
      }

      const event = await ctx.db.events.get(comment.eventId);
      const isOwner = Boolean(event) && event.creatorKey === requesterKey;
      if (!isOwner && comment.authorKey !== requesterKey) {
        return null;
      }

      await ctx.db.comments.delete(comment.id);
      return { deleted: true };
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

      const threadComments = await ctx.db.comments
        .withIndex("by_question", (q) => q.eq("questionId", question.id))
        .collect();
      for (const comment of threadComments) {
        await ctx.db.comments.delete(comment.id);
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
