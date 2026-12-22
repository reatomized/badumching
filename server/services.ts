import type { Pictures } from './pictures'
import type { Planners } from './planners'

/**
 * What the server's half of a shared action works with. `createApp` fills it; the actions import
 * this module only inside their server blocks, so no part of it reaches the page.
 */
interface Services {
	planners: Planners
	pictures: Pictures
}

export let planners: Planners
export let pictures: Pictures

export function provide(services: Services): void {
	planners = services.planners
	pictures = services.pictures
}
