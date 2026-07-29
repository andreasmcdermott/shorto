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
  MAX_COMMENT_LENGTH,
  MAX_NAME_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_TITLE_LENGTH,
  RANK_MEDALS,
  acceptedAnswer,
  authorEmoji,
  authorHue,
  authorTagFor,
  cleanComment,
  cleanName,
  cleanQuestion,
  cleanTitle,
  displayAuthor,
  eventEmoji,
  hashString,
  heatLabel,
  randomParticipantKey,
  relativeTime,
  sortQuestions,
  type CommentView,
  type EventPayload,
  type EventSummary,
  type QuestionView
} from "../shared/qa";

const PARTICIPANT_STORAGE_KEY = "shorto:participant";
const NAME_STORAGE_KEY = "shorto:name";
const CONFETTI_COLORS = ["#818cf8", "#f472b6", "#fbbf24", "#34d399", "#60a5fa", "#f87171", "#c084fc"];

const ASK_PLACEHOLDERS = [
  "Ask the thing everyone is thinking…",
  "What would you like to ask?",
  "Go on, ask the spicy one 🌶️",
  "Something you'd love an answer to…",
  "The question you almost unmuted yourself to ask…"
];

const EMPTY_STATE_LINES = [
  "Crickets. 🦗 Be the brave first question.",
  "Nothing yet — the floor is yours. 🎤",
  "Empty room, big opportunity. Ask away! ✨"
];

const COMMENT_PLACEHOLDERS = [
  "Add an answer or a follow-up…",
  "Know the answer? Drop it here…",
  "Pile on with context or a follow-up…"
];

/* ---------------------------------------------------------------- storage */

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

/* ------------------------------------------------------------ animations */

const STYLE_ID = "shorto-styles";
const REVEAL_CLASS = "shorto-ready";
const REVEAL_FALLBACK_MS = 2000;

/*
 * Lakebed's HTML shell ships no stylesheet: Tailwind is fetched from a CDN and
 * compiled in the browser, so the app would paint unstyled for a beat. This
 * critical CSS is injected before the first render — it matches Tailwind's own
 * resets and our `bg-neutral-950` page colour, and keeps the body invisible
 * until Tailwind is live. The keyframed reveal is a JS-free safety valve, so a
 * blocked or failed CDN can never leave a permanently blank page.
 */
const BASE_CSS = `
:root { color-scheme: dark; }
html { background: #0a0a0a; }
body {
  margin: 0;
  background: #0a0a0a;
  color: #f5f5f5;
  font-family: ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
  visibility: hidden;
  animation: shorto-reveal 0s linear ${REVEAL_FALLBACK_MS}ms forwards;
}
html.${REVEAL_CLASS} body { visibility: visible; animation: none; }
@keyframes shorto-reveal { to { visibility: visible; } }

/* Branded pulse while styles boot, instead of an empty dark screen. It fades
   itself out on the same JS-free deadline as the reveal above. */
html:not(.${REVEAL_CLASS})::before {
  content: "";
  position: fixed;
  inset: 0;
  width: 34px;
  height: 34px;
  margin: auto;
  border-radius: 11px;
  background: linear-gradient(135deg, #6366f1, #a855f7 55%, #d946ef);
  animation: shorto-boot 1.1s ease-in-out infinite, shorto-boot-out 0s linear ${REVEAL_FALLBACK_MS}ms forwards;
}
html.${REVEAL_CLASS}::before { content: none; }
@keyframes shorto-boot { 0%, 100% { opacity: .4; transform: scale(.88); } 50% { opacity: 1; transform: scale(1); } }
@keyframes shorto-boot-out { to { opacity: 0; visibility: hidden; } }
`;

const KEYFRAMES = `
@keyframes shorto-pop { 0% { transform: scale(1); } 40% { transform: scale(1.22); } 100% { transform: scale(1); } }
@keyframes shorto-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
@keyframes shorto-float { 0% { opacity: 0; transform: translateY(0) scale(.7); } 25% { opacity: 1; } 100% { opacity: 0; transform: translateY(-30px) scale(1.15); } }
@keyframes shorto-blob { 0%, 100% { transform: translate(0, 0) scale(1); } 33% { transform: translate(40px, -50px) scale(1.12); } 66% { transform: translate(-30px, 30px) scale(.94); } }
@keyframes shorto-wiggle { 0%, 100% { transform: rotate(0); } 25% { transform: rotate(-9deg); } 75% { transform: rotate(9deg); } }
@keyframes shorto-confetti { 0% { opacity: 1; transform: translate3d(0, 0, 0) rotate(0); } 100% { opacity: 0; transform: translate3d(var(--dx, 0px), var(--dy, 140px), 0) rotate(var(--rot, 360deg)); } }
@keyframes shorto-toast { 0% { opacity: 0; transform: translateY(14px) scale(.95); } 10% { opacity: 1; transform: none; } 85% { opacity: 1; transform: none; } 100% { opacity: 0; transform: translateY(10px) scale(.97); } }
.s-pop { animation: shorto-pop .35s ease-out; }
.s-rise { animation: shorto-rise .35s ease-out both; }
.s-float { animation: shorto-float .85s ease-out forwards; }
.s-blob { animation: shorto-blob 20s ease-in-out infinite; }
.s-wiggle:hover { animation: shorto-wiggle .5s ease-in-out; }
@media (prefers-reduced-motion: reduce) {
  .s-pop, .s-rise, .s-float, .s-blob, .s-wiggle:hover { animation: none !important; }
}
`;

function installBaseStyles() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) {
    return;
  }

  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `${BASE_CSS}${KEYFRAMES}`;
  (document.head ?? document.documentElement).appendChild(style);
}

/** Reveal the app as soon as Tailwind's runtime stylesheet is actually applied. */
function revealWhenStylesReady(timeoutMs = REVEAL_FALLBACK_MS - 200) {
  if (typeof document === "undefined" || !document.body) {
    return;
  }

  const root = document.documentElement;
  const probe = document.createElement("div");
  probe.className = "hidden";
  probe.setAttribute("aria-hidden", "true");
  document.body.appendChild(probe);

  const startedAt = Date.now();
  const reveal = () => {
    probe.remove();
    root.classList.add(REVEAL_CLASS);
  };

  const tick = () => {
    // Tailwind's preflight turns `hidden` into `display: none`; until its
    // stylesheet exists the probe is still a plain block.
    if (window.getComputedStyle(probe).display === "none" || Date.now() - startedAt > timeoutMs) {
      reveal();
      return;
    }

    window.requestAnimationFrame(tick);
  };

  window.requestAnimationFrame(tick);
}

installBaseStyles();

if (typeof document !== "undefined") {
  if (document.body) {
    revealWhenStylesReady();
  } else {
    document.addEventListener("DOMContentLoaded", () => revealWhenStylesReady(), { once: true });
  }
}

function toast(message: string) {
  const node = document.createElement("div");
  node.textContent = message;
  node.style.cssText = [
    "position:fixed",
    "left:50%",
    "bottom:28px",
    "transform:translateX(-50%)",
    "z-index:60",
    "padding:10px 16px",
    "border-radius:999px",
    "background:rgba(23,23,23,.95)",
    "border:1px solid rgba(129,140,248,.45)",
    "color:#ede9fe",
    "font:500 14px/1.2 ui-sans-serif,system-ui,sans-serif",
    "box-shadow:0 12px 32px rgba(0,0,0,.45)",
    "animation:shorto-toast 2.4s ease-out forwards",
    "pointer-events:none"
  ].join(";");
  document.body.appendChild(node);
  window.setTimeout(() => node.remove(), 2500);
}

function confettiBurst(origin?: { x: number; y: number }, count = 22) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  const x = origin?.x ?? window.innerWidth / 2;
  const y = origin?.y ?? window.innerHeight / 3;
  const layer = document.createElement("div");
  layer.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:70;pointer-events:none`;

  for (let index = 0; index < count; index += 1) {
    const piece = document.createElement("span");
    const size = 6 + Math.round(Math.random() * 6);
    piece.style.cssText = [
      "position:absolute",
      `width:${size}px`,
      `height:${size * (Math.random() > 0.5 ? 1 : 0.45)}px`,
      `background:${CONFETTI_COLORS[index % CONFETTI_COLORS.length]}`,
      `border-radius:${Math.random() > 0.5 ? "2px" : "999px"}`,
      `--dx:${Math.round((Math.random() - 0.5) * 260)}px`,
      `--dy:${90 + Math.round(Math.random() * 160)}px`,
      `--rot:${Math.round(Math.random() * 720 - 360)}deg`,
      `animation:shorto-confetti ${700 + Math.round(Math.random() * 600)}ms cubic-bezier(.2,.7,.4,1) forwards`
    ].join(";");
    layer.appendChild(piece);
  }

  document.body.appendChild(layer);
  window.setTimeout(() => layer.remove(), 1500);
}

/* ----------------------------------------------------------------- hooks */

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

function pickOne<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/* ------------------------------------------------------------- identity */

const ANON_STORAGE_AUTHED = "shorto:anon:authed";
const ANON_STORAGE_GUEST = "shorto:anon:guest";

type AuthState = {
  isLoading?: boolean;
  isAuthenticated: boolean;
  userId: string;
  displayName?: string;
};

type ProfileView = { displayName: string; googleName: string } | null;

type Identity = {
  auth: AuthState;
  profile: ProfileView | undefined;
  anonymous: boolean;
  onToggleAnon: () => void;
  onRename: (name: string) => Promise<void>;
  guestName: string;
  onGuestNameChange: (value: string) => void;
  /** The same per-author tag the server will compute for this browser's post, so the preview chip matches the rendered post. */
  selfTag: string;
};

function anonStorageKey(authed: boolean): string {
  return authed ? ANON_STORAGE_AUTHED : ANON_STORAGE_GUEST;
}

/** Signed-in users post as themselves by default; guests post anonymously. */
function defaultAnon(authed: boolean): boolean {
  const stored = readStorage(anonStorageKey(authed));
  if (stored === "1") {
    return true;
  }
  if (stored === "0") {
    return false;
  }
  return !authed;
}

/**
 * The single explicit "post as me / post anonymously" control. Signed-in users
 * see their account display name with an inline rename (no separate settings
 * page); guests get a free-text name field. The checkbox is the sole source of
 * truth for anonymity on every post, so attribution is never accidental.
 */
function IdentityControl({
  auth,
  profile,
  anonymous,
  onToggleAnon,
  onRename,
  guestName,
  onGuestNameChange,
  selfTag
}: Identity) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  if (auth.isLoading) {
    return <span className="text-xs text-neutral-600">loading identity…</span>;
  }

  const signedIn = auth.isAuthenticated;
  const effectiveName = profile?.displayName || auth.displayName || "you";

  async function saveName() {
    setSaving(true);
    try {
      await onRename(cleanName(draft));
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
      {anonymous ? (
        <AuthorChip anonymous />
      ) : signedIn ? (
        editing ? (
          <span className="inline-flex items-center gap-1">
            <input
              autoFocus
              className="min-w-0 max-w-[14rem] rounded-lg border border-neutral-700 bg-neutral-950 px-2 py-1 text-xs text-neutral-100 outline-none transition focus:border-indigo-500"
              maxLength={MAX_NAME_LENGTH}
              placeholder={auth.displayName || "Your name"}
              value={draft}
              onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  void saveName();
                } else if (event.key === "Escape") {
                  setEditing(false);
                }
              }}
            />
            <button
              className="rounded-md border border-indigo-400/40 bg-indigo-500/10 px-2 py-1 font-medium text-indigo-200 transition hover:bg-indigo-500/20 disabled:opacity-40"
              disabled={saving}
              type="button"
              onClick={() => void saveName()}
            >
              {saving ? "…" : "Save"}
            </button>
            <button className="text-neutral-600 transition hover:text-neutral-300" type="button" onClick={() => setEditing(false)}>
              ✕
            </button>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span className="text-neutral-600">posting as</span>
            <AuthorChip name={effectiveName} tag={selfTag} />
            <button
              className="text-neutral-600 transition hover:text-neutral-300"
              title="Change your display name"
              type="button"
              onClick={() => {
                setDraft(profile?.displayName || "");
                setEditing(true);
              }}
            >
              ✏️
            </button>
          </span>
        )
      ) : (
        <span className="inline-flex items-center gap-1.5">
          <span className="text-neutral-600">posting as</span>
          <input
            className="min-w-0 max-w-[12rem] rounded-lg border border-neutral-800 bg-neutral-950 px-2.5 py-1 text-xs text-neutral-100 outline-none transition placeholder:text-neutral-600 focus:border-indigo-500"
            maxLength={MAX_NAME_LENGTH}
            placeholder="Your name (optional)"
            value={guestName}
            onInput={(event) => onGuestNameChange((event.currentTarget as HTMLInputElement).value)}
          />
          <AuthorChip name={guestName} tag={selfTag} />
        </span>
      )}
      <label className="inline-flex cursor-pointer select-none items-center gap-1.5 text-neutral-400">
        <input checked={anonymous} className="h-3.5 w-3.5 accent-indigo-500" type="checkbox" onChange={onToggleAnon} />
        Post anonymously
      </label>
    </span>
  );
}

/* ------------------------------------------------------------ components */

function CopyButton({ label = "Copy link", value }: { label?: string; value: string }) {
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
    toast("Link copied — go bug your coworkers 📋");
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <button
      className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition active:scale-95 ${
        copied
          ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-200"
          : "border-indigo-400/40 bg-indigo-500/10 text-indigo-200 hover:border-indigo-300 hover:bg-indigo-500/20"
      }`}
      type="button"
      onClick={() => void copy()}
    >
      {copied ? "Copied! 🎉" : `🔗 ${label}`}
    </button>
  );
}

function AuthorChip({
  name,
  tag,
  anonymous
}: {
  name?: string;
  tag?: string;
  anonymous?: boolean;
}) {
  const isAnon = anonymous || !name || !name.trim();
  const label = isAnon ? ANONYMOUS_LABEL : displayAuthor(name!);
  // Derive the playful emoji + hue from a stable per-author seed (the server's
  // tag for other people, the account id / browser token for yourself), so a
  // rename keeps the same 🦩 and two people who both type "Sam" don't collide.
  const seed = isAnon ? "" : (tag && tag.trim() ? tag : name!);
  const hue = seed ? authorHue(seed) : null;

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium"
      style={
        hue === null
          ? { borderColor: "rgba(115,115,115,.35)", background: "rgba(115,115,115,.12)", color: "#d4d4d4" }
          : {
              borderColor: `hsl(${hue} 80% 65% / .4)`,
              background: `hsl(${hue} 80% 60% / .14)`,
              color: `hsl(${hue} 85% 82%)`
            }
      }
    >
      <span aria-hidden="true">{seed ? authorEmoji(seed) : "🥸"}</span>
      <span className={hue === null ? "italic" : ""}>{label}</span>
    </span>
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
              <img alt="" className="h-6 w-6 rounded-full ring-2 ring-indigo-500/40" referrerPolicy="no-referrer" src={auth.picture} />
            ) : null}
            <span className="max-w-[9rem] truncate">{auth.displayName}</span>
          </span>
          <button className="text-sm text-neutral-500 transition hover:text-neutral-200" type="button" onClick={() => signOut()}>
            Sign out
          </button>
        </>
      ) : (
        <SignInWithGoogle className="rounded-full border border-neutral-700 px-3.5 py-1.5 text-sm font-medium text-neutral-300 transition hover:border-indigo-400/60 hover:text-white" />
      )}
    </div>
  );
}

function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
      <div className="s-blob absolute -left-24 -top-24 h-72 w-72 rounded-full bg-indigo-600/25 blur-3xl" />
      <div
        className="s-blob absolute -right-20 top-32 h-80 w-80 rounded-full bg-fuchsia-600/20 blur-3xl"
        style={{ animationDelay: "-7s" }}
      />
      <div
        className="s-blob absolute bottom-0 left-1/3 h-72 w-72 rounded-full bg-amber-500/15 blur-3xl"
        style={{ animationDelay: "-13s" }}
      />
    </div>
  );
}

function Shell({ children }: { children: preact.ComponentChildren }) {
  return (
    <div className="relative min-h-screen bg-neutral-950 text-neutral-100">
      <Backdrop />
      <div className="relative mx-auto flex min-h-screen max-w-3xl flex-col px-5 py-8">
        <header className="mb-8 flex items-center justify-between gap-4">
          <Link className="s-wiggle group flex items-center gap-2.5" to="/">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-fuchsia-500 text-lg shadow-lg shadow-indigo-900/40">
              💬
            </span>
            <span className="bg-gradient-to-r from-indigo-300 via-violet-200 to-fuchsia-300 bg-clip-text text-lg font-bold tracking-tight text-transparent">
              shorto
            </span>
          </Link>
          <AuthBar />
        </header>
        <main className="flex-1">{children}</main>
        <footer className="mt-14 border-t border-neutral-900 pt-4 text-xs text-neutral-600">
          Internal live Q&A · anyone with the link can ask & upvote · made with ✨ and Lakebed
        </footer>
      </div>
    </div>
  );
}

function HomePage() {
  const auth = useAuth();
  const events = useQuery<EventSummary[]>("myEvents");
  const createEvent = useMutation<[title: string], { slug: string } | null>("createEvent");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const now = useNow();
  const canCreate = auth.isAuthenticated;

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    const cleaned = cleanTitle(title);
    if (!cleaned || busy || !canCreate) {
      return;
    }

    setBusy(true);
    try {
      const created = await createEvent(cleaned);
      if (created?.slug) {
        setTitle("");
        confettiBurst();
        navigate(`/e/${created.slug}`);
      } else {
        toast("Could not create the event — try signing in again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="s-rise mb-12">
        <span className="inline-flex items-center gap-2 rounded-full border border-indigo-400/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-200">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-indigo-300" />
          </span>
          live Q&A for meetings
        </span>

        <h1 className="mt-4 text-4xl font-black leading-tight tracking-tight sm:text-5xl">
          Ask anything.{" "}
          <span className="bg-gradient-to-r from-indigo-400 via-fuchsia-400 to-amber-300 bg-clip-text text-transparent">
            Upvote the good stuff.
          </span>
        </h1>
        <p className="mt-4 max-w-xl text-neutral-400">
          Spin up an event, drop the link in chat, and let the room ask. Your audience never signs in — questions are
          anonymous unless someone adds a name. 🥸
        </p>

        {auth.isLoading ? (
          <div className="mt-7 h-[58px] animate-pulse rounded-2xl border border-neutral-800 bg-neutral-900/60" />
        ) : canCreate ? (
          <form className="mt-7 flex flex-col gap-3 sm:flex-row" onSubmit={(event) => void onSubmit(event)}>
            <input
              className="min-w-0 flex-1 rounded-2xl border border-neutral-800 bg-neutral-900/80 px-4 py-3.5 text-base outline-none transition placeholder:text-neutral-600 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
              maxLength={MAX_TITLE_LENGTH}
              placeholder="Name your event — e.g. Engineering All Hands 🎤"
              value={title}
              onInput={(event) => setTitle((event.currentTarget as HTMLInputElement).value)}
            />
            <button
              className="rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-6 py-3.5 font-semibold text-white shadow-lg shadow-indigo-900/30 transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
              disabled={!cleanTitle(title) || busy}
              type="submit"
            >
              {busy ? "Creating…" : "Create event 🚀"}
            </button>
          </form>
        ) : (
          <div className="mt-7 flex flex-col gap-4 rounded-2xl border border-indigo-400/25 bg-indigo-500/[0.07] p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-semibold text-neutral-100">🔐 Sign in to host an event</p>
              <p className="mt-1 text-sm text-neutral-400">
                Hosting is tied to your account, so you keep your links, moderation, and accepted answers on any
                device. Joining an event never needs an account.
              </p>
            </div>
            <SignInWithGoogle className="shrink-0 rounded-2xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-5 py-3 font-semibold text-white shadow-lg shadow-indigo-900/30 transition hover:brightness-110 active:scale-95" />
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-neutral-500">
          <span aria-hidden="true">📂</span> Your events
        </h2>
        {!canCreate ? (
          <p className="rounded-2xl border border-dashed border-neutral-800 px-4 py-10 text-center text-sm text-neutral-500">
            Sign in to see the events you host. 🔑
          </p>
        ) : events.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-neutral-800 px-4 py-10 text-center text-sm text-neutral-500">
            Nothing here yet — events you create show up so you never lose the link. 🔖
          </p>
        ) : (
          <ul className="space-y-2.5">
            {events.map((event, index) => {
              const hue = hashString(event.slug) % 360;
              return (
                <li
                  className="s-rise group flex flex-wrap items-center gap-3 rounded-2xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 transition hover:-translate-y-0.5 hover:border-neutral-700 hover:shadow-lg hover:shadow-black/30"
                  key={event.id}
                  style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-xl"
                    style={{ background: `hsl(${hue} 70% 55% / .16)`, border: `1px solid hsl(${hue} 70% 60% / .3)` }}
                  >
                    {eventEmoji(event.slug)}
                  </span>
                  <Link className="min-w-0 flex-1" to={`/e/${event.slug}`}>
                    <span className="block truncate font-medium group-hover:text-white">{event.title}</span>
                    <span className="text-xs text-neutral-500">
                      {event.questionCount === 0 ? "no questions yet" : `${event.questionCount} ${event.questionCount === 1 ? "question" : "questions"}`} ·{" "}
                      {relativeTime(event.createdAt, now)}
                      {event.closed ? " · 🔒 closed" : ""}
                    </span>
                  </Link>
                  <CopyButton value={shareUrl(event.slug)} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

function CommentRow({
  comment,
  isOwner,
  now,
  onDelete,
  onSetAnswer
}: {
  comment: CommentView;
  isOwner: boolean;
  now: number;
  onDelete: () => void;
  onSetAnswer: (isAnswer: boolean) => void;
}) {
  return (
    <li
      className={`group/comment rounded-xl border px-3 py-2.5 transition ${
        comment.isAnswer
          ? "border-emerald-400/40 bg-emerald-400/[0.07]"
          : "border-neutral-800 bg-neutral-950/60 hover:border-neutral-700"
      }`}
    >
      {comment.isAnswer ? (
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-300">
          <span aria-hidden="true">✅</span> Accepted answer
        </p>
      ) : null}
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{comment.body}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
        <AuthorChip name={comment.authorName} tag={comment.authorTag} />
        <span aria-hidden="true">·</span>
        <span>{relativeTime(comment.createdAt, now)}</span>
        <span className="ml-auto flex items-center gap-2">
          {isOwner ? (
            <button
              className={`rounded-full border px-2 py-0.5 font-medium transition ${
                comment.isAnswer
                  ? "border-emerald-400/40 text-emerald-300 hover:bg-emerald-400/10"
                  : "border-neutral-700 text-neutral-400 opacity-0 hover:border-emerald-400/50 hover:text-emerald-300 focus:opacity-100 group-hover/comment:opacity-100"
              }`}
              type="button"
              onClick={() => onSetAnswer(!comment.isAnswer)}
            >
              {comment.isAnswer ? "Unmark answer" : "✅ Mark as answer"}
            </button>
          ) : null}
          {comment.canDelete ? (
            <button
              className="opacity-0 transition hover:text-red-400 focus:opacity-100 group-hover/comment:opacity-100"
              type="button"
              onClick={onDelete}
            >
              🗑
            </button>
          ) : null}
        </span>
      </div>
    </li>
  );
}

function CommentThread({
  identity,
  isOwner,
  locked,
  now,
  onAdd,
  onDeleteComment,
  onSetAnswer,
  ownerAfterClose,
  question
}: {
  identity: Identity;
  isOwner: boolean;
  locked: boolean;
  now: number;
  onAdd: (body: string) => Promise<void>;
  onDeleteComment: (commentId: string) => void;
  onSetAnswer: (commentId: string, isAnswer: boolean) => void;
  ownerAfterClose: boolean;
  question: QuestionView;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const placeholder = useMemo(() => pickOne(COMMENT_PLACEHOLDERS), []);

  async function submit(event: Event) {
    event.preventDefault();
    const cleaned = cleanComment(draft);
    if (!cleaned || busy) {
      return;
    }

    setBusy(true);
    try {
      await onAdd(cleaned);
      setDraft("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 border-t border-neutral-800/80 pt-3">
      {question.comments.length > 0 ? (
        <ul className="space-y-2">
          {question.comments.map((comment) => (
            <CommentRow
              comment={comment}
              isOwner={isOwner}
              key={comment.id}
              now={now}
              onDelete={() => onDeleteComment(comment.id)}
              onSetAnswer={(isAnswer) => onSetAnswer(comment.id, isAnswer)}
            />
          ))}
        </ul>
      ) : null}

      {locked ? (
        <p className="pt-1 text-xs text-neutral-600">🔒 Event closed — no new comments.</p>
      ) : (
        <form className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(event) => void submit(event)}>
          <textarea
            className="min-w-0 flex-1 resize-y rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm outline-none transition placeholder:text-neutral-600 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
            maxLength={MAX_COMMENT_LENGTH}
            placeholder={placeholder}
            rows={2}
            value={draft}
            onInput={(event) => setDraft((event.currentTarget as HTMLTextAreaElement).value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                void submit(event);
              }
            }}
          />
          <button
            className="shrink-0 rounded-xl border border-indigo-400/40 bg-indigo-500/10 px-4 py-2 text-sm font-medium text-indigo-200 transition hover:border-indigo-300 hover:bg-indigo-500/20 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!cleanComment(draft) || busy}
            type="submit"
          >
            {busy ? "Posting…" : "Comment 💬"}
          </button>
        </form>
      )}
      {!locked ? (
        <div className="mt-2">
          {ownerAfterClose ? (
            <p className="mb-1.5 text-xs text-amber-300/80">🔒 Closed — only you can still post answers</p>
          ) : null}
          <IdentityControl {...identity} />
        </div>
      ) : null}
    </div>
  );
}

function QuestionCard({
  identity,
  disabled,
  index,
  isOwner,
  now,
  onAddComment,
  onDelete,
  onDeleteComment,
  onSetAnswer,
  onToggleVote,
  question,
  rank
}: {
  identity: Identity;
  disabled: boolean;
  index: number;
  isOwner: boolean;
  now: number;
  onAddComment: (body: string) => Promise<void>;
  onDelete: () => void;
  onDeleteComment: (commentId: string) => void;
  onSetAnswer: (commentId: string, isAnswer: boolean) => void;
  onToggleVote: () => void;
  question: QuestionView;
  rank: number | null;
}) {
  const [pop, setPop] = useState(0);
  const [open, setOpen] = useState(false);
  const heat = heatLabel(question.votes);
  const medal = rank !== null && rank < RANK_MEDALS.length ? RANK_MEDALS[rank] : null;
  const answer = acceptedAnswer(question);
  const commentCount = question.comments.length;

  function onVote(event: MouseEvent) {
    if (!question.votedByViewer) {
      setPop(Date.now());
      const target = event.currentTarget as HTMLElement;
      const box = target.getBoundingClientRect();
      confettiBurst({ x: box.left + box.width / 2, y: box.top }, 10);
    }

    onToggleVote();
  }

  return (
    <li
      className="s-rise group relative flex gap-3 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-3 transition hover:-translate-y-0.5 hover:border-neutral-700 hover:shadow-lg hover:shadow-black/30"
      style={{ animationDelay: `${Math.min(index, 10) * 35}ms` }}
    >
      <div className="relative shrink-0">
        {medal ? (
          <span
            aria-hidden="true"
            className="absolute -right-2 -top-2 z-10 grid h-6 w-6 place-items-center rounded-full bg-neutral-950 text-sm ring-1 ring-neutral-800"
          >
            {medal}
          </span>
        ) : null}
        <button
          aria-label={question.votedByViewer ? "Remove upvote" : "Upvote"}
          aria-pressed={question.votedByViewer}
          className={`${pop ? "s-pop" : ""} flex h-14 w-12 flex-col items-center justify-center rounded-xl border text-sm font-bold transition active:scale-90 ${
            question.votedByViewer
              ? "border-transparent bg-gradient-to-b from-indigo-500 to-fuchsia-500 text-white shadow-lg shadow-indigo-900/40"
              : "border-neutral-800 bg-neutral-950 text-neutral-400 hover:-translate-y-0.5 hover:border-indigo-400/50 hover:text-indigo-200"
          } disabled:cursor-not-allowed disabled:opacity-40`}
          disabled={disabled}
          key={pop}
          type="button"
          onClick={onVote}
        >
          <span aria-hidden="true" className="text-xs leading-none">
            ▲
          </span>
          <span className="mt-1 leading-none">{question.votes}</span>
        </button>
        {pop ? (
          <span
            aria-hidden="true"
            className="s-float pointer-events-none absolute -top-1 left-1/2 -translate-x-1/2 text-sm font-bold text-indigo-300"
            key={`float-${pop}`}
          >
            +1
          </span>
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-neutral-100">{question.body}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
          <AuthorChip name={question.authorName} tag={question.authorTag} />
          <span aria-hidden="true">·</span>
          <span>{relativeTime(question.createdAt, now)}</span>
          {question.answered ? (
            <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 font-medium text-emerald-200">
              ✅ answered
            </span>
          ) : null}
          {heat ? (
            <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 font-medium text-amber-200">
              {heat}
            </span>
          ) : null}
          <button
            aria-expanded={open}
            className={`rounded-full border px-2 py-0.5 font-medium transition ${
              open
                ? "border-indigo-400/40 bg-indigo-500/10 text-indigo-200"
                : "border-neutral-800 text-neutral-400 hover:border-neutral-600 hover:text-neutral-200"
            }`}
            type="button"
            onClick={() => setOpen(!open)}
          >
            💬 {commentCount === 0 ? "comment" : commentCount}
          </button>
          {question.canDelete ? (
            <button
              className="ml-auto opacity-0 transition hover:text-red-400 focus:opacity-100 group-hover:opacity-100"
              type="button"
              onClick={onDelete}
            >
              🗑 delete
            </button>
          ) : null}
        </div>

        {answer && !open ? (
          <button
            className="mt-2.5 block w-full rounded-xl border border-emerald-400/40 bg-emerald-400/[0.07] px-3 py-2 text-left transition hover:bg-emerald-400/[0.12]"
            type="button"
            onClick={() => setOpen(true)}
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-300">
              <span aria-hidden="true">✅</span> Answer · {displayAuthor(answer.authorName)}
            </span>
            <span className="mt-1 line-clamp-3 block whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">
              {answer.body}
            </span>
          </button>
        ) : null}

        {open ? (
          <CommentThread
            identity={identity}
            isOwner={isOwner}
            locked={disabled && !isOwner}
            now={now}
            ownerAfterClose={disabled && isOwner}
            question={question}
            onAdd={onAddComment}
            onDeleteComment={onDeleteComment}
            onSetAnswer={onSetAnswer}
          />
        ) : null}
      </div>
    </li>
  );
}

function EventPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const auth = useAuth();
  const profile = useObjectQuery<{ displayName: string; googleName: string } | null>("myProfile", {});
  const setDisplayName = useMutation<[name: string], { displayName: string } | null>("setDisplayName");
  const key = useMemo(() => participantKey(), []);
  const { data, loading } = useObjectQuery<EventPayload>("event", { slug, participantKey: key });
  const askQuestion = useMutation<
    [slug: string, body: string, authorName: string, participantKey: string, anonymous: boolean],
    { id: string } | null
  >("askQuestion");
  const toggleVote = useMutation<[questionId: string, participantKey: string], unknown>("toggleVote");
  const deleteQuestion = useMutation<[questionId: string, participantKey: string], unknown>("deleteQuestion");
  const setEventClosed = useMutation<[eventId: string, closed: boolean, participantKey: string], unknown>("setEventClosed");
  const addComment = useMutation<
    [questionId: string, body: string, authorName: string, participantKey: string, anonymous: boolean],
    { id: string } | null
  >("addComment");
  const deleteComment = useMutation<[commentId: string, participantKey: string], unknown>("deleteComment");
  const setAnswer = useMutation<[commentId: string, isAnswer: boolean, participantKey: string], unknown>("setAnswer");

  const [body, setBody] = useState("");
  const [guestName, setGuestName] = useState(() => readStorage(NAME_STORAGE_KEY));
  const [anon, setAnon] = useState<boolean>(() => defaultAnon(auth.isAuthenticated));
  const [sort, setSort] = useState<"top" | "new">("top");
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const placeholder = useMemo(() => pickOne(ASK_PLACEHOLDERS), []);
  const emptyLine = useMemo(() => pickOne(EMPTY_STATE_LINES), []);
  const now = useNow();

  // Re-seed the anonymous default when the auth state flips (sign in/out).
  useEffect(() => {
    setAnon(defaultAnon(auth.isAuthenticated));
  }, [auth.isAuthenticated]);

  const closed = Boolean(data?.event.closed);
  const questions = useMemo(() => sortQuestions(data?.questions ?? [], sort), [data?.questions, sort]);
  const remaining = MAX_QUESTION_LENGTH - body.length;

  const identity: Identity = {
    auth,
    profile: profile.data,
    anonymous: anon,
    onToggleAnon: toggleAnon,
    onRename,
    guestName,
    onGuestNameChange: setGuestName,
    selfTag: authorTagFor(
      anon
        ? ""
        : auth.isAuthenticated
          ? cleanName(profile?.displayName || auth.displayName || "")
          : cleanName(guestName),
      auth.isAuthenticated ? auth.userId : `anon:${key}`
    )
  };

  function toggleAnon() {
    setAnon((prev) => {
      const next = !prev;
      writeStorage(anonStorageKey(auth.isAuthenticated), next ? "1" : "0");
      return next;
    });
  }

  async function onRename(newName: string) {
    const res = await setDisplayName(newName);
    if (res === null && auth.isAuthenticated) {
      toast("Could not save your name — please try again.");
    } else {
      toast(res?.displayName ? "Display name saved ✅" : "Cleared — back to your Google name.");
    }
  }

  /** Resolve how the next post is attributed based on the current identity. */
  function postingFor(): { authorName: string; anonymous: boolean } {
    if (anon) {
      return { authorName: "", anonymous: true };
    }
    if (auth.isAuthenticated) {
      return { authorName: cleanName(profile?.displayName || auth.displayName || ""), anonymous: false };
    }
    return { authorName: cleanName(guestName), anonymous: false };
  }

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    const cleanedBody = cleanQuestion(body);
    if (!cleanedBody || busy || closed) {
      return;
    }

    setBusy(true);
    try {
      const { authorName, anonymous } = postingFor();
      if (!auth.isAuthenticated) {
        writeStorage(NAME_STORAGE_KEY, cleanName(guestName));
      }
      await askQuestion(slug, cleanedBody, authorName, key, anonymous);
      setBody("");
      confettiBurst();
      toast(anonymous ? "Posted anonymously 🥸" : `Posted as ${authorName || "Anonymous"} ✅`);
      bodyRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <p className="animate-pulse py-16 text-center text-neutral-500">
        <span className="text-2xl">🎙️</span>
        <br />
        Warming up the mic…
      </p>
    );
  }

  if (!data) {
    return (
      <div className="s-rise rounded-2xl border border-neutral-800 bg-neutral-900/60 p-10 text-center">
        <p className="text-4xl">🕵️</p>
        <h1 className="mt-3 text-xl font-semibold">Event not found</h1>
        <p className="mt-2 text-sm text-neutral-500">That link is invalid, or the event has left the building.</p>
        <Link
          className="mt-5 inline-block rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110"
          to="/"
        >
          Create a new event 🚀
        </Link>
      </div>
    );
  }

  const total = data.questions.length;
  const totalVotes = data.questions.reduce((sum, question) => sum + question.votes, 0);
  const answered = data.questions.filter((question) => question.answered).length;

  async function onAddComment(questionId: string, commentBody: string) {
    const { authorName, anonymous } = postingFor();
    if (!auth.isAuthenticated) {
      writeStorage(NAME_STORAGE_KEY, cleanName(guestName));
    }
    await addComment(questionId, commentBody, authorName, key, anonymous);
    toast(anonymous ? "Comment added anonymously 💬" : `Comment added as ${authorName || "Anonymous"} 💬`);
  }

  function onSetAnswer(commentId: string, isAnswer: boolean) {
    void setAnswer(commentId, isAnswer, key);
    if (isAnswer) {
      confettiBurst();
      toast("Marked as the answer ✅");
    }
  }

  return (
    <>
      <section className="s-rise mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs">
              {closed ? (
                <span className="rounded-full border border-neutral-700 bg-neutral-800/60 px-2.5 py-1 font-medium text-neutral-300">
                  🔒 Closed
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 font-medium text-emerald-200">
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-300" />
                  </span>
                  Live
                </span>
              )}
              <span className="text-neutral-500">
                {total === 0 ? "no questions yet" : `${total} ${total === 1 ? "question" : "questions"}`}
                {totalVotes > 0 ? ` · ${totalVotes} ${totalVotes === 1 ? "upvote" : "upvotes"}` : ""}
                {answered > 0 ? ` · ✅ ${answered} answered` : ""}
              </span>
            </div>
            <h1 className="mt-2 flex items-start gap-2 text-2xl font-bold tracking-tight sm:text-3xl">
              <span aria-hidden="true">{eventEmoji(data.event.slug)}</span>
              <span className="bg-gradient-to-r from-white to-neutral-400 bg-clip-text text-transparent">
                {data.event.title}
              </span>
            </h1>
          </div>
          {data.isOwner ? (
            <button
              className="rounded-full border border-neutral-700 px-3.5 py-1.5 text-sm text-neutral-300 transition hover:border-neutral-500 hover:text-white active:scale-95"
              type="button"
              onClick={() => void setEventClosed(data.event.id, !closed, key)}
            >
              {closed ? "🔓 Reopen" : "🔒 Close"}
            </button>
          ) : null}
        </div>

        <div className="mt-4 flex items-center gap-2 rounded-2xl border border-dashed border-neutral-700 bg-neutral-900/40 px-3 py-2">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-neutral-400">{shareUrl(data.event.slug)}</span>
          <CopyButton value={shareUrl(data.event.slug)} />
        </div>
      </section>

      <section className="s-rise mb-8 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
        {closed ? (
          <div className="py-2 text-center text-sm text-neutral-500">
            <p>🔒 This event is closed for new questions and upvotes. The classics stay up.</p>
            {data.isOwner ? (
              <p className="mt-1 text-xs text-amber-300/80">
                You're the owner — you can still comment and mark answers, then reshare the link. ✅
              </p>
            ) : null}
          </div>
        ) : (
          <form className="space-y-3" onSubmit={(event) => void onSubmit(event)}>
            <textarea
              className="w-full resize-y rounded-xl border border-neutral-800 bg-neutral-950 px-3.5 py-3 text-[15px] outline-none transition placeholder:text-neutral-600 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
              maxLength={MAX_QUESTION_LENGTH}
              placeholder={placeholder}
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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <IdentityControl {...identity} />
              </div>
              <button
                className="rounded-xl bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-5 py-2.5 font-semibold text-white shadow-lg shadow-indigo-900/30 transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
                disabled={!cleanQuestion(body) || busy}
                type="submit"
              >
                {busy ? "Posting…" : "Ask 🎤"}
              </button>
            </div>
            <div className="flex items-center justify-end text-xs text-neutral-600">
              <span className={remaining < 40 ? (remaining < 15 ? "text-red-400" : "text-amber-400") : ""}>
                {remaining} left · ⌘↵ to post
              </span>
            </div>
          </form>
        )}
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-neutral-500">
            <span aria-hidden="true">🙋</span> Questions
          </h2>
          <div className="flex overflow-hidden rounded-full border border-neutral-800 p-0.5 text-xs">
            {(["top", "new"] as const).map((mode) => (
              <button
                className={`rounded-full px-3 py-1.5 transition ${
                  sort === mode
                    ? "bg-gradient-to-r from-indigo-500 to-fuchsia-500 font-semibold text-white"
                    : "text-neutral-500 hover:text-neutral-200"
                }`}
                key={mode}
                type="button"
                onClick={() => setSort(mode)}
              >
                {mode === "top" ? "🔥 Top" : "🕒 Newest"}
              </button>
            ))}
          </div>
        </div>

        {questions.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-neutral-800 px-4 py-12 text-center text-sm text-neutral-500">
            {emptyLine}
          </p>
        ) : (
          <ul className="space-y-2.5">
            {questions.map((question, index) => (
              <QuestionCard
                identity={identity}
                disabled={closed}
                index={index}
                isOwner={data.isOwner}
                key={question.id}
                now={now}
                question={question}
                rank={sort === "top" && question.votes > 0 ? index : null}
                onAddComment={(commentBody) => onAddComment(question.id, commentBody)}
                onDelete={() => void deleteQuestion(question.id, key)}
                onDeleteComment={(commentId) => void deleteComment(commentId, key)}
                onSetAnswer={onSetAnswer}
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
    <div className="s-rise rounded-2xl border border-neutral-800 bg-neutral-900/60 p-10 text-center">
      <p className="text-4xl">🧭</p>
      <h1 className="mt-3 text-xl font-semibold">Nothing to see here</h1>
      <Link
        className="mt-5 inline-block rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-4 py-2 text-sm font-medium text-white transition hover:brightness-110"
        to="/"
      >
        Back home 🏠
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
