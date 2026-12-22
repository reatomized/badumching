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

`backendAtom` (`#shared/api`) is the server: `main.tsx` sets the real one, a story its fake. The
server (`server/`, Hono on Node with one SQLite file) keeps one JSON document per account.

- **Store actions are shared.** The device runs `store.x(…)` at once and sends the call; the server
  runs the same action on its copy (`entities/planner/model/commands.ts`). So an action listed in
  `SHARED` stays synchronous, takes arguments `devalue` can encode (no functions, no local dates),
  gets ids from `uid()` and the time from `now()` (`model/call.ts`), and reads no other atom to
  decide what the planner becomes. Writing `focusAtom` or `noticeAtom` is fine: a replay has its own.
- Anything past atoms (DOM, storage) checks `replicaAtom()`. Hooks run in replays too.
- A new shared action needs a line in `SHARED` and in `CALLS` of `commands.test.ts`.
- A change with no command (undo, pictures) goes up as a whole document over the copy the device
  last saw, and merges on refusal (`merge.ts`).
- **Server actions** are `*.rpc.ts` with `withRpc()`. Their body goes in
  `if (import.meta.env.SSR) { … }` with every `#server/*` import inside it, or it ships to the page;
  `lint:server-code` checks.
- Keep API keys the person pastes into Settings out of the synced document (`forRemote`).
- Every edit stamp is past the one before (`nextStamp`): sync tells copies apart by stamp.
- A sign-in link takes only a numeric code for its own address, and asks before it signs in,
  unless this device is already signed in as that address.

## Tests

Browser journeys are kahraman stories in `src/app/integration/`; `.storybook/README.md` is the
guide. Logic gets unit tests next to it; `server/app.test.ts` drives the real server in memory.

## Checks

Run `mise run ci` before committing a change, or its parts: `format:check`, `lint`, `typecheck`,
`test:run`, `lint:steiger`, `lint:fallow`. hk runs the fast ones on commit.
