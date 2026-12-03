# Agent instructions

## State and UI

- Reatom owns state. The planner document is `dataAtom`; change it only through `store` actions
  (`src/lib/store.ts`), so every edit lands in the undo history and reaches sync.
- The UI is `@reatom/jsx`. Components run once; reactive parts are atoms or functions in props and
  children. Render lists with `each` and switch shapes with `keyed`/`when` (`src/ui/each.ts`), so a
  keystroke never rebuilds the rows around it. Never import React.
- Side effects live in `ref` callbacks that return their cleanup, or in the action that handles
  the event. Do not add an effect to keep two atoms in step; derive with `computed`.

## Navigation

Routes own the address (`src/lib/routes.ts`). Move between views with `goView`; store actions
return outcomes and never navigate, so the caller (a button, a tool) decides where to go next.

## Sync

The cloud copy is one JSON document per account. `planners.save` stores it only over the copy
the device last saw; `src/lib/sync.ts` merges and retries on refusal. Keep API keys the person
pastes into Settings out of the synced document (`forRemote`).

## Checks

Run `mise run typecheck`, `mise run lint`, `mise run test` and, for UI changes, `mise run e2e`.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
