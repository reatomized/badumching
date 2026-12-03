import { clearStack, connectLogger, context } from '@reatom/core'

// Every atom read and write runs in an explicit frame: the app's root frame, or a story's own.
// Async code carries its frame across `await` with `wrap`.
clearStack()

export const rootFrame = context.start()

const isTestWorker = '__vitest_worker__' in globalThis

if (!isTestWorker && import.meta.env['VITE_CONNECT_LOGGER'] === 'true') rootFrame.run(connectLogger)
