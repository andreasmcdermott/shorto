import {
  Link,
  Route,
  Router,
  Routes,
  SignInWithGoogle,
  navigate,
  signOut,
  useAuth,
  useMutation,
  useParams,
  useQuery
} from "lakebed/client";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ANONYMOUS_LABEL,
  MAX_NAME_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_TITLE_LENGTH,
  cleanName,
  cleanQuestion,
  cleanTitle,
  displayAuthor,
  randomParticipantKey,
  relativeTime,
  sortQuestions,
  type EventPayload,
  type EventSummary,
  type QuestionView
} from "../shared/qa";

const PARTICIPANT_STORAGE_KEY = "shorto:participant";
const NAME_STORAGE_KEY = "shorto:name";

function readStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private-mode browsers simply lose vote de-duplication.
  }
}

/** Stable per-browser key used for vote de-duplication and delete permissions. */
function participantKey(): string {
  const existing = readStorage(PARTICIPANT_STORAGE_KEY);
  if (existing) {
    return existing;
  }

  const created = randomParticipantKey();
  writeStorage(PARTICIPANT_STORAGE_KEY, created);
  return created;
}

function shareUrl(slug: string): string {
  const rawBase = (window as unknown as { __LAKEBED_BASE_PATH__?: string }).__LAKEBED_BASE_PATH__ ?? "";
  const base = rawBase.replace(/\/+$/, "");
  return `${window.location.origin}${base}/e/${slug}`;
}

/**
 * `useQuery` yields `[]` before the first server result, which is a fine
 * fallback for list queries but not for object queries, so unwrap it.
 */
function useObjectQuery<T>(name: string, args: Record<string, unknown>): { data: T | null; loading: boolean } {
  const raw = useQuery<T | null | unknown[]>(name, args);
  if (Array.isArray(raw)) {
    return { data: null, loading: true };
  }

  return { data: (raw ?? null) as T | null, loading: false };
}

function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);

  return now;
}

function CopyButton({ className, label = "Copy link", value }: { className?: string; label?: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const field = document.createElement("input");
      field.value = value;
      document.body.appendChild(field);
      field.select();
      document.execCommand("copy");
      field.remove();
    }

    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <button
      className={
        className ??
        "shrink-0 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-sm font-medium text-indigo-200 transition hover:border-indigo-400 hover:bg-indigo-500/20"
      }
      type="button"
      onClick={() => void copy()}
    >
      {copied ? "Copied!" : label}
    </button>
  );
}

function AuthBar() {
  const auth = useAuth();

  return (
    <div className="flex items-center gap-3">
      {auth.isLoading ? (
        <span className="text-sm text-neutral-500">…</span>
      ) : auth.isAuthenticated ? (
        <>
          <span className="flex items-center gap-2 text-sm text-neutral-400">
            {auth.picture ? (
              <img alt="" className="h-6 w-6 rounded-full" referrerPolicy="no-referrer" src={auth.picture} />
            ) : null}
            <span className="max-w-[10rem] truncate">{auth.displayName}</span>
          </span>
          <button className="text-sm text-neutral-500 transition hover:text-neutral-200" type="button" onClick={() => signOut()}>
            Sign out
          </button>
        </>
      ) : (
        <SignInWithGoogle className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm font-medium text-neutral-300 transition hover:border-neutral-500 hover:text-white" />
      )}
    </div>
  );
}

function Shell({ children }: { children: preact.ComponentChildren }) {
  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-5 py-8">
        <header className="mb-8 flex items-center justify-between gap-4">
          <Link className="flex items-center gap-2 text-lg font-semibold tracking-tight" to="/">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-500 font-bold text-white">S</span>
            shorto
          </Link>
          <AuthBar />
        </header>
        <main className="flex-1">{children}</main>
        <footer className="mt-12 border-t border-neutral-900 pt-4 text-xs text-neutral-600">
          Internal live Q&A · anyone with an event link can ask and upvote
        </footer>
      </div>
    </div>
  );
}

function HomePage() {
  const key = useMemo(() => participantKey(), []);
  const events = useQuery<EventSummary[]>("myEvents", { participantKey: key });
  const createEvent = useMutation<[title: string, participantKey: string], { slug: string } | null>("createEvent");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const now = useNow();

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    const cleaned = cleanTitle(title);
    if (!cleaned || busy) {
      return;
    }

    setBusy(true);
    try {
      const created = await createEvent(cleaned, key);
      if (created?.slug) {
        setTitle("");
        navigate(`/e/${created.slug}`);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="mb-10">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Ask anything, upvote the best</h1>
        <p className="mt-3 max-w-xl text-neutral-400">
          Create an event, share the link, and collect questions from the room. No accounts needed — questions are
          anonymous unless someone adds a name.
        </p>

        <form className="mt-6 flex flex-col gap-3 sm:flex-row" onSubmit={(event) => void onSubmit(event)}>
          <input
            className="min-w-0 flex-1 rounded-xl border border-neutral-800 bg-neutral-900 px-4 py-3 text-base outline-none transition placeholder:text-neutral-600 focus:border-indigo-500"
            maxLength={MAX_TITLE_LENGTH}
            placeholder="Event name — e.g. Engineering All Hands"
            value={title}
            onInput={(event) => setTitle((event.currentTarget as HTMLInputElement).value)}
          />
          <button
            className="rounded-xl bg-indigo-500 px-5 py-3 font-medium text-white transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!cleanTitle(title) || busy}
            type="submit"
          >
            {busy ? "Creating…" : "Create event"}
          </button>
        </form>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-neutral-500">Your events</h2>
        {events.length === 0 ? (
          <p className="rounded-xl border border-dashed border-neutral-800 px-4 py-8 text-center text-sm text-neutral-500">
            Events you create appear here, so you can find the link again.
          </p>
        ) : (
          <ul className="space-y-2">
            {events.map((event) => (
              <li
                className="flex flex-wrap items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900/50 px-4 py-3"
                key={event.id}
              >
                <Link className="min-w-0 flex-1" to={`/e/${event.slug}`}>
                  <span className="block truncate font-medium">{event.title}</span>
                  <span className="text-xs text-neutral-500">
                    {event.questionCount} {event.questionCount === 1 ? "question" : "questions"} ·{" "}
                    {relativeTime(event.createdAt, now)}
                    {event.closed ? " · closed" : ""}
                  </span>
                </Link>
                <CopyButton value={shareUrl(event.slug)} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function QuestionCard({
  question,
  now,
  onToggleVote,
  onDelete,
  disabled
}: {
  question: QuestionView;
  now: number;
  onToggleVote: () => void;
  onDelete: () => void;
  disabled: boolean;
}) {
  return (
    <li className="flex gap-3 rounded-xl border border-neutral-800 bg-neutral-900/50 p-3">
      <button
        aria-label={question.votedByViewer ? "Remove upvote" : "Upvote"}
        aria-pressed={question.votedByViewer}
        className={`flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-lg border text-sm font-semibold transition ${
          question.votedByViewer
            ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
            : "border-neutral-800 bg-neutral-950 text-neutral-400 hover:border-neutral-600 hover:text-neutral-100"
        } disabled:cursor-not-allowed disabled:opacity-40`}
        disabled={disabled}
        type="button"
        onClick={onToggleVote}
      >
        <span aria-hidden="true" className="text-xs leading-none">
          ▲
        </span>
        <span className="mt-1 leading-none">{question.votes}</span>
      </button>

      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-neutral-100">{question.body}</p>
        <div className="mt-2 flex items-center gap-2 text-xs text-neutral-500">
          <span className={question.authorName ? "text-neutral-400" : "italic"}>{displayAuthor(question.authorName)}</span>
          <span aria-hidden="true">·</span>
          <span>{relativeTime(question.createdAt, now)}</span>
          {question.canDelete ? (
            <>
              <span aria-hidden="true">·</span>
              <button className="text-neutral-500 transition hover:text-red-400" type="button" onClick={onDelete}>
                Delete
              </button>
            </>
          ) : null}
        </div>
      </div>
    </li>
  );
}

function EventPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const key = useMemo(() => participantKey(), []);
  const { data, loading } = useObjectQuery<EventPayload>("event", { slug, participantKey: key });
  const askQuestion = useMutation<
    [slug: string, body: string, authorName: string, participantKey: string],
    { id: string } | null
  >("askQuestion");
  const toggleVote = useMutation<[questionId: string, participantKey: string], unknown>("toggleVote");
  const deleteQuestion = useMutation<[questionId: string, participantKey: string], unknown>("deleteQuestion");
  const setEventClosed = useMutation<[eventId: string, closed: boolean, participantKey: string], unknown>("setEventClosed");

  const [body, setBody] = useState("");
  const [name, setName] = useState(() => readStorage(NAME_STORAGE_KEY));
  const [sort, setSort] = useState<"top" | "new">("top");
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const now = useNow();

  const closed = Boolean(data?.event.closed);
  const questions = useMemo(() => sortQuestions(data?.questions ?? [], sort), [data?.questions, sort]);

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    const cleanedBody = cleanQuestion(body);
    if (!cleanedBody || busy || closed) {
      return;
    }

    setBusy(true);
    try {
      const cleanedName = cleanName(name);
      writeStorage(NAME_STORAGE_KEY, cleanedName);
      await askQuestion(slug, cleanedBody, cleanedName, key);
      setBody("");
      bodyRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="text-neutral-500">Loading event…</p>;
  }

  if (!data) {
    return (
      <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-8 text-center">
        <h1 className="text-xl font-semibold">Event not found</h1>
        <p className="mt-2 text-sm text-neutral-500">This link is invalid or the event was removed.</p>
        <Link className="mt-4 inline-block text-sm text-indigo-400 hover:text-indigo-300" to="/">
          Create a new event
        </Link>
      </div>
    );
  }

  return (
    <>
      <section className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{data.event.title}</h1>
            <p className="mt-1 text-sm text-neutral-500">
              {data.questions.length} {data.questions.length === 1 ? "question" : "questions"}
              {closed ? " · closed for new questions" : ""}
            </p>
          </div>
          {data.isOwner ? (
            <button
              className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-300 transition hover:border-neutral-500 hover:text-white"
              type="button"
              onClick={() => void setEventClosed(data.event.id, !closed, key)}
            >
              {closed ? "Reopen event" : "Close event"}
            </button>
          ) : null}
        </div>

        <div className="mt-4 flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-900/50 px-3 py-2">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-neutral-400">{shareUrl(data.event.slug)}</span>
          <CopyButton value={shareUrl(data.event.slug)} />
        </div>
      </section>

      <section className="mb-8 rounded-xl border border-neutral-800 bg-neutral-900/50 p-4">
        {closed ? (
          <p className="text-sm text-neutral-500">This event is closed. Existing questions stay visible.</p>
        ) : (
          <form className="space-y-3" onSubmit={(event) => void onSubmit(event)}>
            <textarea
              className="w-full resize-y rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-[15px] outline-none transition placeholder:text-neutral-600 focus:border-indigo-500"
              maxLength={MAX_QUESTION_LENGTH}
              placeholder="What would you like to ask?"
              ref={bodyRef}
              rows={3}
              value={body}
              onInput={(event) => setBody((event.currentTarget as HTMLTextAreaElement).value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  void onSubmit(event as unknown as SubmitEvent);
                }
              }}
            />
            <div className="flex flex-wrap items-center gap-3">
              <input
                className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm outline-none transition placeholder:text-neutral-600 focus:border-indigo-500"
                maxLength={MAX_NAME_LENGTH}
                placeholder={`Your name (optional — posts as ${ANONYMOUS_LABEL})`}
                value={name}
                onInput={(event) => setName((event.currentTarget as HTMLInputElement).value)}
              />
              <span className="text-xs text-neutral-600">{MAX_QUESTION_LENGTH - body.length}</span>
              <button
                className="rounded-lg bg-indigo-500 px-4 py-2 font-medium text-white transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={!cleanQuestion(body) || busy}
                type="submit"
              >
                {busy ? "Posting…" : "Ask"}
              </button>
            </div>
          </form>
        )}
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-neutral-500">Questions</h2>
          <div className="flex overflow-hidden rounded-lg border border-neutral-800 text-xs">
            {(["top", "new"] as const).map((mode) => (
              <button
                className={`px-3 py-1.5 transition ${
                  sort === mode ? "bg-neutral-800 text-white" : "text-neutral-500 hover:text-neutral-200"
                }`}
                key={mode}
                type="button"
                onClick={() => setSort(mode)}
              >
                {mode === "top" ? "Top" : "Newest"}
              </button>
            ))}
          </div>
        </div>

        {questions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-neutral-800 px-4 py-10 text-center text-sm text-neutral-500">
            No questions yet. Be the first to ask.
          </p>
        ) : (
          <ul className="space-y-2">
            {questions.map((question) => (
              <QuestionCard
                disabled={closed}
                key={question.id}
                now={now}
                question={question}
                onDelete={() => void deleteQuestion(question.id, key)}
                onToggleVote={() => void toggleVote(question.id, key)}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function NotFoundPage() {
  return (
    <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-8 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <Link className="mt-4 inline-block text-sm text-indigo-400 hover:text-indigo-300" to="/">
        Go home
      </Link>
    </div>
  );
}

export function App() {
  return (
    <Router>
      <Shell>
        <Routes>
          <Route element={<HomePage />} path="/" />
          <Route element={<EventPage />} path="/e/:slug" />
          <Route element={<NotFoundPage />} path="*" />
        </Routes>
      </Shell>
    </Router>
  );
}
