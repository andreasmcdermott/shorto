# shorto

A tiny Slido alternative for internal meetings, built as a Lakebed capsule.

## What it does

- **Create an event** — requires Google sign-in, so hosting survives a cleared browser or a second device. You get a
  random, unguessable link (`/e/<slug>`) that anyone can open with no account.
- **Ask questions** — questions are posted as `Anonymous` by default; adding a name is optional and remembered per browser.
- **Upvote questions** — one vote per person per question, toggleable. Sort by **Top** or **Newest**.
- **Comment on questions** — anyone with the link can reply in a thread: an answer, a follow-up, extra context.
- **Accepted answers** — only the event creator can mark one comment per question as **the answer**. That comment is
  pinned in emerald, shown inline even when the thread is collapsed, and flips the question to ✅ answered.
- **Live updates** — questions, comments, and vote counts stream to every open tab over Lakebed's reactive queries.
- **Light moderation** — the event creator can delete any question or comment and close/reopen the event; authors can
  delete their own.
- **Closing freezes the audience, not the owner** — a closed event blocks new questions, upvotes, and participant
  comments, but the creator can still post comments and mark answers, then reshare the link so people read the
  write-up asynchronously.

## Run locally

```sh
npx lakebed dev --port 4321
```

Then open http://localhost:4321.

Inspect local state while dev is running:

```sh
npx lakebed db dump --port 4321
npx lakebed logs --port 4321
```

## Deploy

```sh
npx lakebed deploy
```

Anonymous deploys expire, so claim the deploy to keep it (and optionally reserve a subdomain):

```sh
npx lakebed claim
npx lakebed domains add shorto.lakebed.app
```

## Layout

- `server/index.ts` — schema (`events`, `questions`, `votes`, `comments`), public `event` / `myEvents` queries, and the
  `createEvent`, `askQuestion`, `toggleVote`, `deleteQuestion`, `addComment`, `setAnswer`, `deleteComment`,
  `setEventClosed` mutations. Also serves `GET /api/status`.
  A question's `answered` state is derived from whether its thread contains an accepted answer — no extra column.
- `client/index.tsx` — Preact UI: home page (create + your events) and the public event page.
- `shared/qa.ts` — pure types, input cleaning, slug generation, sorting, and relative-time helpers.

## Styling notes

Lakebed's HTML shell ships no stylesheet — Tailwind is loaded from a CDN and compiled in the browser — so an
unstyled flash is the default. `client/index.tsx` injects critical CSS at module scope (before the first render)
that sets the dark page colours and keeps `body` invisible until Tailwind is live, showing a small branded pulse
meanwhile. Two safety valves prevent a permanently blank page: a JS deadline (1.8s) and a JS-free CSS keyframe
that reveals the content at 2s even if the CDN never answers.

## Identity notes

Hosting and participating use different identities, on purpose:

- **Hosts** are keyed on `ctx.auth.userId` (the immutable `google:usr_…` subject). `createEvent` rejects
  unauthenticated callers, so `events.creatorKey` is always an account — ownership can never be lost by clearing
  browser storage, and it works on any device you sign in from.
- **The audience never signs in.** Every signed-out visitor shares one server-side guest id (`guest:local`), so a
  per-browser token in `localStorage` (`shorto:participant`, ~119 bits) is passed with each call and used only for
  vote de-duplication and "delete my own question/comment". It is a convenience key, not a security boundary — which
  matches the product, since events are public to anyone holding the link.

### How a post is attributed

Attribution is one explicit choice — a **Post anonymously** checkbox shown on every ask/comment — so a name is
never carried forward by accident:

- **Signed-in users** default to posting as themselves. The name shown is the Google display name, overridable once
  as a stable nickname via an inline edit on the identity chip (no separate settings page). The nickname lives in a
  `profiles` table keyed on `userId`.
- **Guests** default to anonymous and get a free-text name field (it's all they have); they only become named by
  unchecking the box.
- **Anonymous is real.** An anonymous post stores `authorKey = anon:<per-browser token>`, **never** the Google
  user id — so nobody with database/deploy access can tie the question back to an account. The name the client sends
  is also dropped server-side, so a stray name can't leak.
- **Self-deletion still works** for your own anonymous posts, from the same browser: deletion matches the post's
  `authorKey` against either your account id *or* your per-browser token.

### Playful author chips

Each non-anonymous author gets a stable emoji + hue derived from a short, non-reversible tag the server computes
from the author key (`authorTag`), so a rename keeps the same 🦩 and two people who both type "Sam" get different
chips. Anonymous posts all render the same neutral 🥸 chip — deliberately not distinguishable, so they can't be
clustered.

Ownership checks always re-read the event server-side, so hiding a control in the UI is never the security boundary.
