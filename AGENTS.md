# Agent instructions

## Layout

`src/` follows Feature-Sliced Design: `app`, `pages`, `widgets`, `features`, `entities/planner`,
`shared`. A slice imports lower layers only, through their `index.ts`; `mise run lint:steiger`
checks it. Imports use the `#` aliases (`#entities/planner`, `#shared/ui`). Tool configuration
lives in `.config/` (mise tasks in `.config/mise/conf.d/`, hk, Fallow, steiger, scripts).

## State and UI

- Reatom owns state. The planner document is `dataAtom`; change it only through `store` actions
  (`src/entities/planner/model/store.ts`), so every edit lands in the undo history and reaches
  sync.
- `src/setup.ts` calls `clearStack()`: atoms are read and written only inside a Reatom frame. Carry
  the frame across `await` with `await wrap(promise)`, and into timers, observers and other
  external callbacks with `wrap(fn)`, `window` and `document` event handlers included. `listen`
  (`#shared/ui`) already binds its handler. Call `wrap` outside an `import()` expression: a
  production build runs that expression later, from Vite's preload helper.
- The UI is `@reatom/jsx`. Components run once; reactive parts are atoms or functions in props and
  children. Render lists with `each` and switch shapes with `keyed`/`when` (`#shared/ui`), so a
  keystroke never rebuilds the rows around it. Never import React. JSX compiles to the injected
  `h`/`hf`, so no local may take either name; lint enforces it.
- Side effects live in `ref` callbacks that return their cleanup, or in the action that handles
  the event. Do not add an effect to keep two atoms in step; derive with `computed`.

## Text

Interface text is in Paraglide catalogs, `messages/{en,ru}/<slice>.json`, called as `m.key()`
(`#paraglide/messages.js`); counts use plural variants. Dates format with `getLocale()`. Text for
the agent (WebMCP tool descriptions and results, the screenshot prompt) stays English. Changing
the language reloads the page.

## Navigation

Routes own the address (`src/shared/router.ts`). Move between views with `goView`; store actions
return outcomes and never navigate, so the caller (a button, a tool) decides where to go next.

## Sync

The backend sits in `backendAtom` (`#shared/api`): `main.tsx` sets the deployment, a story sets
fakes. The cloud copy is one JSON text per account. `planners.save` stores it only over the
copy the device last saw; `features/account/model/sync.ts` merges and retries on refusal. Keep API
keys the person pastes into Settings out of the synced document (`forRemote`).

- Every edit stamp is past the one before (`nextStamp`): sync tells edits apart by stamp.
- A Convex document holds under 1 MiB, so the planner text travels and is stored in parts
  (`splitParts`, `plannerParts`). A save over `MAX_SAVE_BYTES` stops with a message.
- A sign-in link takes only a numeric code for its own address, and asks before it signs in,
  unless this device is already signed in as that address.
- A Convex mutation that throws rolls back all its writes, `ctx.storage.delete` included. To
  refuse an input and still clean up after it, return a value that says so.

## Tests

Browser journeys are kahraman stories in `src/app/integration/`; `.storybook/README.md` is the
guide. Logic gets unit tests next to it, Convex functions get convex-test tests.

## Agent skills

`.config/mise.toml` declares the skills and `.config/mise.lock` pins their commits; mise links them
into `.agents/skills` and `.claude/skills` on the next `mise run`. `mise run skills:update` moves
the pins.

## Checks

Run `mise run ci` before committing a change, or its parts: `format:check`, `lint`, `typecheck`,
`test:run`, `lint:steiger`, `lint:fallow`. hk runs the fast ones on commit.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
