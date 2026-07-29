# shorto

A tiny Slido alternative for internal meetings, built as a Lakebed capsule.

## What it does

- **Create an event** — you get a random, unguessable link (`/e/<slug>`). Anyone with the link can open it, no account required.
- **Ask questions** — questions are posted as `Anonymous` by default; adding a name is optional and remembered per browser.
- **Upvote questions** — one vote per person per question, toggleable. Sort by **Top** or **Newest**.
- **Live updates** — questions and vote counts stream to every open tab over Lakebed's reactive queries.
- **Light moderation** — the event creator can delete any question and close/reopen the event; askers can delete their own questions.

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

- `server/index.ts` — schema (`events`, `questions`, `votes`), public `event` / `myEvents` queries, and the
  `createEvent`, `askQuestion`, `toggleVote`, `deleteQuestion`, `setEventClosed` mutations. Also serves
  `GET /api/status`.
- `client/index.tsx` — Preact UI: home page (create + your events) and the public event page.
- `shared/qa.ts` — pure types, input cleaning, slug generation, sorting, and relative-time helpers.

## Identity notes

Signed-in (Google) visitors are keyed on their immutable Lakebed user id. Signed-out visitors all share one
server-side guest id, so a per-browser participant token in `localStorage` is used for vote de-duplication and
for "delete my own question". That token is a convenience key, not a security boundary — which matches the
product: events are public to anyone holding the link.
