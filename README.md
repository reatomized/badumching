<img src="assets/icon.svg" width="64" height="64" alt="">

# badumching

A weekly planner: five weekday cards, a weekend card and Notes, with pages (documents, journals,
kanban boards, Gantt timelines, social calendars), goals, a Monday review, a voice and chat
assistant, and sync across devices. [PRODUCT.md](PRODUCT.md) describes the product and
[DESIGN.md](DESIGN.md) the look.

This is a port of [sdras/badumching](https://github.com/sdras/badumching) (Apache-2.0) to
[Reatom](https://github.com/reatom/reatom) and [Convex](https://convex.dev):

- State lives in Reatom atoms and actions (`src/lib/store.ts`); the planner is one document, and
  every change is an undoable store action.
- The UI is [`@reatom/jsx`](https://www.reatom.dev/reference/jsx): native DOM nodes, no virtual
  DOM. Lists render through `each` (`src/ui/each.ts`), keyed by id, so typing in one block updates
  that block only.
- Views are routes (`src/lib/routes.ts`): `/`, `/page/:id`, `/archive/:id` and `/guide`.
- Sync talks to Convex through [`@reatomized/convex`](https://github.com/reatomized/convex). Each
  account keeps one planner document in the `planners` table; a save lands only over the copy the
  device last saw, and otherwise the two copies are merged block by block (`src/lib/merge.ts`).
- Sign-in is [Better Auth](https://better-auth.com) on Convex with a six-digit code by email. The
  email also carries a link that signs in on its own.

Everything works signed out: the planner lives in this browser's storage, and sync starts once
you sign in.

## Run it

[mise](https://mise.jdx.dev) installs Node and [nub](https://www.npmjs.com/package/@nubjs/nub)
and the dependencies:

```sh
mise run dev
```

This creates a Convex deployment on this machine (no account needed), writes its address to
`.env.local`, sets the sign-in environment, and starts Convex and Vite. Open
<http://localhost:5173>.

Without `RESEND_API_KEY` the deployment sends no email: sign-in codes go to a dev mailbox.

```sh
mise run mailbox you@example.com
```

## Tasks

| Task                 | What it does                                                    |
| -------------------- | --------------------------------------------------------------- |
| `mise run dev`       | Convex and Vite, after `convex:setup`                           |
| `mise run test`      | Unit tests and Convex function tests (Vitest, convex-test)      |
| `mise run e2e`       | Playwright tests against the real backend, desktop and phone    |
| `mise run typecheck` | `tsc -b` over the app, the Convex functions and the tests       |
| `mise run lint`      | oxlint                                                          |
| `mise run build`     | Type-check and build to `dist/`                                 |

## Deploy

1. Create a Convex project (`npx convex login`, then `nub exec convex dev --configure`) and deploy
   with `nub exec convex deploy`.
2. On the deployment, set:

   | Variable             | Value                                                   |
   | -------------------- | ------------------------------------------------------- |
   | `SITE_URL`           | Where the app is served, such as `https://example.com`  |
   | `BETTER_AUTH_SECRET` | A random secret: `openssl rand -base64 32`              |
   | `RESEND_API_KEY`     | A [Resend](https://resend.com) key for sign-in emails   |
   | `EMAIL_FROM`         | The sender, such as `badumching <hi@example.com>`       |

3. Build with `VITE_CONVEX_URL` (the `.convex.cloud` URL) and `VITE_CONVEX_SITE_URL` (the
   `.convex.site` URL) set, and serve `dist/` with every path falling back to `index.html`.

API keys pasted into Settings (Anthropic, Unsplash, Gemini) stay in the browser and are never
synced.
