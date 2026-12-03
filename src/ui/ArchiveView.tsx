import { computed } from '@reatom/core'
import { dataAtom } from '../lib/store'
import { formatWeekRange, formatWeekTitle, weekNumber } from '../lib/week'
import { Intention } from './Intention'
import { WeekGrid } from './WeekGrid'

export function ArchiveView({ weekId }: { weekId: string }) {
  const week = computed(() => dataAtom().archive.find((w) => w.id === weekId), `archive#${weekId}`)
  if (!week()) return null
  const live = () => week()!
  return (
    <div class="view">
      <header class="view-head week-head">
        <div class="view-heading">
          <span class="eyebrow">{() => `Week ${weekNumber(live().start)} · ${formatWeekRange(live().start)}`}</span>
          <h1 class="view-title">{() => `Week of ${formatWeekTitle(live().start)}`}</h1>
          <Intention text={() => live().intention} readOnly />
        </div>
        <div class="view-tools">
          <span class="chip">Archived</span>
        </div>
      </header>
      <WeekGrid week={live} live={false} />
    </div>
  )
}
