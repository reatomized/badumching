# One stockroom, twice: Convex and Reatom

An experiment, not a product. The same small app is written once the way the Convex documentation recommends and once on the `@reatom/sync` prototype ([reatom/reatom#1439](https://github.com/reatom/reatom/pull/1439)). One script drives both through the same events. The report is an artifact of that PR.

Two people share a list of items: add, put, take, rename, remove. Every change writes a line to a log. One rule is known only to the server: how many items fit.

| Folder | What is in it |
| --- | --- |
| `shared/rules.ts` | pure rules, imported by both versions on both sides |
| `convex/`, `convex-app/` | schema, queries, mutations; React with optimistic updates |
| `convex/keyed.ts` | the way around ids that only the server makes |
| `convex/reatom.ts` | `@reatom/sync` inside a Convex mutation |
| `reatom/` | shared actions, client, and a server with one SQLite row |
| `harness/` | a TCP proxy (bytes, delay, broken links) and the scenarios |
| `results/` | the recorded runs |

## Versions

`convex` 1.52.0 with the local backend `precompiled-2026-12-21-26984c6`, `@reatom/core` 1001.3.0, `@reatom/sync` from commit `118c87a`, React 19.3.1, Playwright 1.65.2, Node 26.15.1. `pnpm-lock.yaml` has the rest. No account and no keys are needed.

## Run it

```sh
pnpm install && pnpm exec playwright install chromium --only-shell

# In one terminal: the local Convex backend. It writes .env.local and convex/_generated.
CONVEX_AGENT_MODE=anonymous npx convex dev --typecheck disable --tail-logs disable | tee convex.log

# In another one
pnpm run build:convex && pnpm run build:reatom && V2=1 pnpm run build:reatom
node harness/events.mjs                 # the events; one of them: events.mjs offline
node harness/measure.mjs                # bytes, delay, repeated work
node harness/more.mjs                   # small pages, varied edits, reconnects, two tabs
node harness/tabs.mjs                   # two tabs of one person without a link
node harness/size.mjs                   # bundles and lines of code
node harness/reatom-on-convex.mjs       # Reatom's actions with Convex as the server
node harness/evolve.mjs reatom          # an old tab meets a new server
CONVEX_LOG=convex.log node harness/evolve.mjs convex   # rewrites convex/*.ts for a minute, then restores them
```

The harness uses ports 3210, 4100, 4111, 4112, 4211, 4212 and 4300.

## Limits of the experiment

- Everything runs on one machine. The proxy adds delay, but a local backend says nothing about the speed of a cloud.
- Neither version signs people in. The name in the log is whatever the client says.
- The author of the comparison also wrote a Reatom port of another app.
