export const MAX_TITLE_LENGTH = 90;
export const MAX_QUESTION_LENGTH = 400;
export const MAX_COMMENT_LENGTH = 600;
export const MAX_NAME_LENGTH = 40;
export const ANONYMOUS_LABEL = "Anonymous";

const SLUG_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export type EventSummary = {
  id: string;
  title: string;
  slug: string;
  closed: boolean;
  questionCount: number;
  createdAt: string;
};

export type CommentView = {
  id: string;
  body: string;
  authorName: string;
  /** Stable, non-reversible per-author tag for the playful chip. Empty when anonymous. */
  authorTag: string;
  isAnswer: boolean;
  canDelete: boolean;
  createdAt: string;
};

export type QuestionView = {
  id: string;
  body: string;
  authorName: string;
  /** Stable, non-reversible per-author tag for the playful chip. Empty when anonymous. */
  authorTag: string;
  votes: number;
  votedByViewer: boolean;
  canDelete: boolean;
  answered: boolean;
  comments: CommentView[];
  createdAt: string;
};

export type EventPayload = {
  event: {
    id: string;
    title: string;
    slug: string;
    closed: boolean;
    createdAt: string;
  };
  isOwner: boolean;
  questions: QuestionView[];
};

export function cleanTitle(value: string): string {
  return collapseSpaces(value).slice(0, MAX_TITLE_LENGTH);
}

export function cleanQuestion(value: string): string {
  return value.trim().replace(/\s+\n/g, "\n").slice(0, MAX_QUESTION_LENGTH);
}

export function cleanComment(value: string): string {
  return value.trim().replace(/\s+\n/g, "\n").slice(0, MAX_COMMENT_LENGTH);
}

/** The accepted answer, if the event owner marked one. */
export function acceptedAnswer(question: QuestionView): CommentView | null {
  return question.comments.find((comment) => comment.isAnswer) ?? null;
}

export function cleanName(value: string): string {
  return collapseSpaces(value).slice(0, MAX_NAME_LENGTH);
}

export function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Random, unguessable event slug. Anyone with the link can join. */
export function randomSlug(length = 10): string {
  let out = "";
  for (let index = 0; index < length; index += 1) {
    out += SLUG_ALPHABET[Math.floor(Math.random() * SLUG_ALPHABET.length)];
  }

  return out;
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9]{6,24}$/.test(value);
}

/** Per-browser participant token. Not a security boundary, just vote de-duplication. */
export function isValidParticipantKey(value: string): boolean {
  return /^[A-Za-z0-9_-]{8,64}$/.test(value);
}

export function randomParticipantKey(): string {
  return `${randomSlug(12)}${randomSlug(12)}`;
}

export function displayAuthor(authorName: string): string {
  return authorName.trim() || ANONYMOUS_LABEL;
}

const AUTHOR_EMOJIS = [
  "🦊",
  "🐙",
  "🦉",
  "🐝",
  "🐢",
  "🦄",
  "🐳",
  "🦋",
  "🐸",
  "🦩",
  "🐼",
  "🦖",
  "🐧",
  "🦔",
  "🐨",
  "🦜"
];

const EVENT_EMOJIS = ["🎤", "🎪", "🚀", "🧠", "🍿", "🎯", "🛠️", "🌶️", "🪩", "📣"];

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return Math.abs(hash);
}

/**
 * Short, stable, non-reversible per-author tag used to seed the playful chip.
 * Named posts derive it from the author key (so a rename keeps the same emoji and
 * two people who type "Sam" don't collide); anonymous posts yield "".
 */
export function authorTagFor(authorName: string, authorKey: string): string {
  const name = authorName.trim();
  if (!name) {
    return "";
  }
  // Seed from both name and key so the playful chip updates live as a name is
  // typed (name changes → tag changes), while two different people who type the
  // same name still get different chips (their keys differ). Anonymous posts get
  // an empty tag and render the shared neutral chip.
  return hashString(`${name.toLowerCase()}|${authorKey || ""}`).toString(36).slice(0, 6);
}

/** Deterministic playful identity for a question author. */
export function authorEmoji(authorName: string): string {
  const name = authorName.trim();
  if (!name) {
    return "🥸";
  }

  return AUTHOR_EMOJIS[hashString(name.toLowerCase()) % AUTHOR_EMOJIS.length];
}

export function authorHue(authorName: string): number | null {
  const name = authorName.trim();
  if (!name) {
    return null;
  }

  return hashString(name.toLowerCase()) % 360;
}

export function eventEmoji(slug: string): string {
  return EVENT_EMOJIS[hashString(slug) % EVENT_EMOJIS.length];
}

export const RANK_MEDALS = ["🥇", "🥈", "🥉"];

export function heatLabel(votes: number): string {
  if (votes >= 10) {
    return "🌶️ on fire";
  }

  if (votes >= 5) {
    return "🔥 hot";
  }

  return "";
}

export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) {
    return "";
  }

  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) {
    return "just now";
  }

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

export function sortQuestions(questions: QuestionView[], mode: "top" | "new"): QuestionView[] {
  const copy = [...questions];
  copy.sort((left, right) => {
    if (mode === "top" && right.votes !== left.votes) {
      return right.votes - left.votes;
    }

    return Date.parse(right.createdAt) - Date.parse(left.createdAt);
  });

  return copy;
}
