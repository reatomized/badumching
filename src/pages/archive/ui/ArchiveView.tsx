import { computed } from '@reatom/core'

import { dataAtom, formatWeekRange, formatWeekTitle, weekNumber } from '#entities/planner'
import { m } from '#paraglide/messages.js'
import { Intention, WeekGrid } from '#widgets/week'

export function ArchiveView({ weekId }: { weekId: string }) {
	const week = computed(() => dataAtom().archive.find((w) => w.id === weekId), `archive#${weekId}`)
	if (!week()) return null
	const live = () => week()!
	return (
		<div class="view">
			<header class="view-head week-head">
				<div class="view-heading">
					<span class="eyebrow">
						{() =>
							m.week_range({
								number: weekNumber(live().start),
								range: formatWeekRange(live().start),
							})
						}
					</span>
					<h1 class="view-title">{() => m.week_title({ date: formatWeekTitle(live().start) })}</h1>
					<Intention text={() => live().intention} readOnly />
				</div>
				<div class="view-tools">
					<span class="chip">{m.archive_archived()}</span>
				</div>
			</header>
			<WeekGrid week={live} live={false} />
		</div>
	)
}
