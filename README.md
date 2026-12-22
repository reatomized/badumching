<img src="assets/icon.svg" width="64" height="64" alt="">

# badumching

A weekly planner: five weekday cards, a weekend card and Notes, with pages (documents, journals,
kanban boards, Gantt timelines, social calendars), goals, a Monday review, a voice and chat
assistant, and sync across devices. [PRODUCT.md](PRODUCT.md) describes the product and
[DESIGN.md](DESIGN.md) the look.

**Demo:** <https://acrobatic-elephant-334.eu-west-1.convex.site> (the version before this server)

This is a port of [sdras/badumching](https://github.com/sdras/badumching) (Apache-2.0) to
isomorphic [Reatom](https://github.com/reatom/reatom), laid out like the
[karkas](https://github.com/apphane-dev/karkas) template:

- `src/` follows [Feature-Sliced Design](https://feature-sliced.design), checked by
  [steiger](https://github.com/feature-sliced/steiger): the planner document and its actions are
  the `entities/planner` slice, and every change is an undoable store action.
- The UI is [`@reatom/jsx`](https://www.reatom.dev/reference/jsx): native DOM nodes, no virtual
  DOM. Lists render through `each` (`#shared/ui`), keyed by id, so typing in one block updates
  that block only. Reatom runs with `clearStack()`, so every async step carries its frame.
- Views are routes (`src/shared/router.ts`): `/`, `/page/:id`, `/archive/:id` and `/guide`.
- The server (`server/`) is [Hono](https://hono.dev) on Node with one SQLite file. Store actions run
  on both sides: the browser runs `store.addBlock(…)` at once and sends the call, and the server runs
  the same function on its copy. A device that fell behind takes the server's copy and runs its own
  unsent calls on top; what no call describes (an undo, a picture) goes up as a document and is
  merged block by block. Other devices hear of a new copy through server-sent events.
- Sign-in is [Better Auth](https://better-auth.com) with a six-digit code by email. The
  email also carries a link that signs in on its own.
- The interface speaks English and Russian ([Paraglide](https://inlang.com/m/gerre34r/library-inlang-paraglideJs));
  Settings › Appearance switches it.
- Storybook stories are the browser tests: [kahraman](https://github.com/apphane-dev/kahraman)
  actors drive the app by role and accessible name against a fake server.

Everything works signed out: the planner lives in this browser's storage, and sync starts once
you sign in.

## Run it

[mise](https://mise.jdx.dev) installs Node and [nub](https://www.npmjs.com/package/@nubjs/nub)
and the dependencies:

```sh
mise run dev
```

Open <http://localhost:5173>. The API runs inside the Vite dev server and keeps its data in
`.var/data`. With `--port`, sign-in links point at that port.

Without `RESEND_API_KEY` the dev server sends no email: sign-in codes go to a dev mailbox and to the
terminal.

```sh
mise run mailbox you@example.com
```

## Tasks

Tasks live in `.config/mise/conf.d/`; `mise tasks` lists them all.

| Task                 | What it does                                                 |
| -------------------- | ------------------------------------------------------------ |
| `mise run dev`       | The app and its API on one address                           |
| `mise run start`     | The production build on port 3000                            |
| `mise run storybook` | Storybook at <http://localhost:6006>                         |
| `mise run test:run`  | Unit, server and story tests (Vitest, Chromium)              |
| `mise run typecheck` | TypeScript 7 over the app, Storybook, tooling and the server |
| `mise run lint`      | oxlint through vite-plus                                     |
| `mise run validate`  | Format, fix lint, then tests, types, steiger and Fallow      |
| `mise run ci`        | Every check without fixes, and both builds                   |
| `mise run build`     | The web app and the server to `.var/dist`, and Storybook     |

hk installs Git hooks on `mise run prepare` and runs the fast checks on each commit.

## Deploy

One Node process serves everything and holds the live connections in memory, so run one of it, on a
disk that lasts.

`mise run deploy <ssh-host>` builds the current commit and installs it on a Linux host that has
systemd, Node 24 or later on the system `PATH`, and passwordless `sudo`. The app goes to
`/opt/badumching`, its data to `/var/lib/badumching`. Before the first deploy, put the settings in
`/etc/badumching.env` on the host, readable by root only:

| Variable                     | Value                                                                   |
| ---------------------------- | ----------------------------------------------------------------------- |
| `SITE_URL`                   | Where the app is served, such as `https://example.com`                  |
| `BETTER_AUTH_SECRET`         | A random secret: `openssl rand -base64 32`                              |
| `MAIL_GATEWAY_URL`           | Takes `POST { to, subject, body }` and sends it as an email             |
| `RESEND_API_KEY`             | Or a [Resend](https://resend.com) key for sign-in emails                |
| `EMAIL_FROM`                 | With Resend: the sender, such as `badumching <hi@example.com>`          |
| `PORT`                       | The port to listen on (default 3000), behind a proxy that ends TLS      |
| `TRUST_PROXY`                | `true` when the proxy appends the caller's address to `X-Forwarded-For` |
| `ADDITIONAL_TRUSTED_ORIGINS` | Other origins serving the app, comma-separated (optional)               |

Elsewhere, build with `mise run build:webapp` and `mise run build:server`, copy `.var/dist/server`
and `.var/dist/webapp`, and run `node server/main.js` with the same variables plus
`WEBAPP_OUT_DIR=webapp` and `DATA_DIR`. The server needs no `node_modules`.

Accounts on the earlier Convex deployment do not move over. Each device keeps its own planner, and
the first one to sign in seeds the new account with it.

API keys pasted into Settings (Anthropic, Unsplash, Gemini) stay in the browser and are never
synced.
