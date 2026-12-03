import { wrap } from '@reatom/core'

import { clipOutput, TOOL_SPECS } from '../model/webmcp'

interface ModelContext {
	registerTool(
		tool: {
			name: string
			description: string
			inputSchema: object
			annotations?: object | undefined
			execute(
				args: Record<string, unknown>,
			): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }>
		},
		options: { signal: AbortSignal },
	): void
}

/**
 * Registers the planner's WebMCP tools on `document.modelContext` for as long as the app is
 * mounted. Without the API (most browsers today) it does nothing. A thrown error becomes an
 * `isError` result carrying its message, so the agent reads what to do instead.
 */
export function WebMcpTools() {
	return (
		<span
			hidden
			ref={() => {
				const context = (document as Document & { modelContext?: ModelContext }).modelContext
				if (!context?.registerTool) return
				const controller = new AbortController()
				for (const spec of TOOL_SPECS) {
					// The browser calls tools outside any Reatom frame; each runs in the frame that registered it.
					const run = wrap(spec.execute)
					context.registerTool(
						{
							name: spec.name,
							description: spec.description,
							inputSchema: spec.inputSchema,
							annotations: spec.annotations,
							async execute(args) {
								try {
									return {
										content: [
											{
												type: 'text',
												text: clipOutput(String(await wrap(Promise.resolve(run(args ?? {}))))),
											},
										],
									}
								} catch (e) {
									return {
										content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }],
										isError: true,
									}
								}
							},
						},
						{ signal: controller.signal },
					)
				}
				return () => controller.abort()
			}}
		/>
	)
}
