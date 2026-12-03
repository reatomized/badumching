# Stories are the browser tests

Stories follow [kahraman's recommended style](https://github.com/apphane-dev/kahraman): a story
sets up a reproducible state, and its tests are the steps a person takes in it, found by role and
accessible name. Vitest runs every story test in Chromium; Storybook shows the same stories.

```sh
mise run storybook        # browse them at http://localhost:6006
mise run test:run         # unit, Convex and story tests once
nub exec vp test run --project storybook src/app/integration/Week.stories.tsx   # one file
```

Run these through mise (or a shell with mise activated): the configs read `WEBAPP_OUT_DIR` and
the other variables from `.config/mise/conf.d/`.

## Where things live

| What                             | Where                                              |
| -------------------------------- | -------------------------------------------------- |
| App journeys                     | `src/app/integration/*.stories.tsx`                |
| Page vocabulary for actors       | `src/pages/<page>/testing.ts`, e.g. `withWeekPage` |
| Actor and locators               | `#shared/test` (kahraman)                          |
| The fake Convex deployment       | `#shared/mocks` (`deployment`, `fakeBackend`)      |
| Frame, planner and backend setup | `.storybook/storyFrame.ts`                         |
| Viewports                        | `.storybook/viewports.ts` (match `src/index.css`)  |

## Writing a story

```tsx
import preview from '#.storybook/preview'
import { App } from '#app/App'
import { dayCard, withWeekPage } from '#pages/week/testing'
import { button, createActor, text } from '#shared/test'

const I = createActor().extend(withWeekPage)

const meta = preview.meta({
	title: 'Integration/Week',
	render: () => <App />,
	loaders: [(context) => I.init(context)],
})
export default meta

export const EmptyWeek = meta.story({ name: 'Empty week' })

EmptyWeek.test('checks an item off', async () => {
	await I.addItem('Tuesday', 'Ship it')
	await I.click(button('Mark done').within(dayCard('Tuesday')))
	await I.see(button('Mark not done').within(dayCard('Tuesday')))
})
```

- Find elements with `role`, `button`, `heading` and `text`, scoped with `.within(...)`. A control
  a story cannot name is missing an accessible name: add one to the component.
- `I.fill` ends with a Tab. To type and then press Enter in the same field, click it and use
  `I.press('text{Enter}')`; key names go in braces.
- Wait on what the person sees: `.wait()` for something that appears, `I.waitExit` for something
  that leaves (the settings drawer animates out).
- A synthetic Escape does not close a native `<dialog>`; check the change itself instead.
- `I.click` takes a locator. For one of several matches, resolve them with
  `I.resolveLocator(locator.all())` and click `() => element`.

## Story state

Each story renders in its own Reatom frame (`storyFrameAddon`), started from a fresh default
planner, an empty fake deployment and cleared browser storage. The app runs under `clearStack()`,
so code that touches an atom outside its frame fails the story with "missing async stack": wrap
the callback or promise with `wrap`.

- Stories run in English: the cleared storage holds no language choice, and the test browser's
  language is English. Name elements by their English text.
- `parameters.planner` rewrites the starting planner: `(data) => ({ ...data, ... })`.
- `parameters.initialPath` starts the router at an address, such as `page/<id>`.
- Stories start signed out (`parameters.convex.auth: 'unauthenticated'`). Sign in through the UI
  with `SIGN_IN_CODE`, the code every fake email carries.
- `inStoryFrame(fn)(context)` runs `fn` in the story's frame, for what no control can do or show:
  another device saving (`saveFromAnotherDevice`), or what the deployment holds
  (`storedPlanner`).
- A Convex function without a fake handler fails the story; add it to `deployment`.

## Viewports

`globals: { viewport: { value: 'phone', isRotated: false } }` resizes the real test page, through
the preview's `beforeEach`. Names: `phone`, `tablet`, `desktop` (the default). Prefix such tests
with `[phone]`.
