<img src="assets/icon.svg" width="64" height="64" alt="">

# badumching

A weekly planner: five weekday cards, a weekend card and Notes, with pages (documents, journals,
kanban boards, Gantt timelines, social calendars), goals, a Monday review, a voice and chat
assistant, and sync across devices. [PRODUCT.md](PRODUCT.md) describes the product and
[DESIGN.md](DESIGN.md) the look.

**Demo:** <https://acrobatic-elephant-334.eu-west-1.convex.site>

This is a port of [sdras/badumching](https://github.com/sdras/badumching) (Apache-2.0) to
[Reatom](https://github.com/reatom/reatom) and [Convex](https://convex.dev), laid out like the
[karkas](https://github.com/apphane-dev/karkas) template:

- `src/` follows [Feature-Sliced Design](https://feature-sliced.design), checked by
  [steiger](https://github.com/feature-sliced/steiger): the planner document and its actions are
  the `entities/planner` slice, and every change is an undoable store action.
- The UI is [`@reatom/jsx`](https://www.reatom.dev/reference/jsx): native DOM nodes, no virtual
  DOM. Lists render through `each` (`#shared/ui`), keyed by id, so typing in one block updates
  that block only. Reatom runs with `clearStack()`, so every async step carries its frame.
- Views are routes (`src/shared/router.ts`): `/`, `/page/:id`, `/archive/:id` and `/guide`.
- Sync talks to Convex through [`@reatomized/convex`](https://github.com/reatomized/convex). Each
  account keeps one planner as JSON text, cut into parts under Convex's 1 MiB document limit
  (`planners` and `plannerParts`), up to 8 MB in all. A save lands only over the copy the device
  last saw, and otherwise the two copies are merged block by block.
- Sign-in is [Better Auth](https://better-auth.com) on Convex with a six-digit code by email. The
  email also carries a link that signs in on its own.
- The interface speaks English and Russian ([Paraglide](https://inlang.com/m/gerre34r/library-inlang-paraglideJs));
  Settings › Appearance switches it.
- Storybook stories are the browser tests: [kahraman](https://github.com/apphane-dev/kahraman)
  actors drive the app by role and accessible name against a fake Convex deployment.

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
<http://localhost:5173>. With `--port`, sign-in links point at that port.

Without `RESEND_API_KEY` the deployment sends no email: setup sets `DEV_MAILBOX=true`, and sign-in
codes go to a dev mailbox. A deployment with neither refuses to send codes.

```sh
mise run mailbox you@example.com
```

## Tasks

Tasks live in `.config/mise/conf.d/`; `mise tasks` lists them all.

| Task                   | What it does                                                          |
| ---------------------- | --------------------------------------------------------------------- |
| `mise run dev`         | Convex and Vite, after `convex:setup`                                 |
| `mise run storybook`   | Storybook at <http://localhost:6006>                                  |
| `mise run test:run`    | Unit, Convex function and story tests (Vitest, convex-test, Chromium) |
| `mise run typecheck`   | TypeScript 7 over the app, Storybook, tooling and Convex functions    |
| `mise run lint`        | oxlint through vite-plus                                              |
| `mise run validate`    | Format, fix lint, then tests, types, steiger and Fallow               |
| `mise run ci`          | Every check without fixes, and both builds                            |
| `mise run build`       | The web app to `.var/dist/webapp` and Storybook                       |
| `mise run deploy:demo` | Functions and web app to the demo deployment in `.env.demo.local`     |

hk installs Git hooks on `mise run prepare` and runs the fast checks on each commit.

## Deploy

1. Create a Convex project (`npx convex login`, then `nub exec convex dev --configure`) and deploy
   with `nub exec convex deploy`.
2. On the deployment, set:

   | Variable                     | Value                                                     |
   | ---------------------------- | --------------------------------------------------------- |
   | `SITE_URL`                   | Where the app is served, such as `https://example.com`    |
   | `BETTER_AUTH_SECRET`         | A random secret: `openssl rand -base64 32`                |
   | `RESEND_API_KEY`             | A [Resend](https://resend.com) key for sign-in emails     |
   | `EMAIL_FROM`                 | The sender, such as `badumching <hi@example.com>`         |
   | `ADDITIONAL_TRUSTED_ORIGINS` | Other origins serving the app, comma-separated (optional) |

3. Build with `VITE_CONVEX_URL` (the `.convex.cloud` URL) and `VITE_CONVEX_SITE_URL` (the
   `.convex.site` URL) set, and serve `.var/dist/webapp` with every path falling back to `index.html`.
   The deployment can serve it itself at its `.convex.site` address: put `CONVEX_DEPLOY_KEY`,
   `DEMO_CONVEX_URL` and `DEMO_CONVEX_SITE_URL` in `.env.demo.local` and run
   `mise run deploy:demo`, which pushes the committed functions and uploads the build.

API keys pasted into Settings (Anthropic, Unsplash, Gemini) stay in the browser and are never
synced.
