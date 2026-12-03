/// <reference types="vite-plus/client" />
import '@total-typescript/ts-reset'

declare global {
	interface ImportMetaEnv {
		readonly VITE_CONVEX_URL?: string
		readonly VITE_CONVEX_SITE_URL?: string
		readonly VITE_CONNECT_LOGGER?: string
	}
	/** When this build was made (ISO 8601), stamped in by vite.config.ts so a device can say which build it runs. */
	const __BUILD__: string
}
