import type { Block } from './types'

/**
 * "Checked off items rise to the top" (Settings › Checked off). Among sibling blocks, the to-dos in
 * `ids` that were just checked move to the top of their list, above the ones already done; ones just
 * unchecked drop to sit right under the done ones. Several at once keep their order.
 *
 * A list here is a run of consecutive to-do siblings: a heading or a note above a checklist stays
 * above it, and a checklist under a second heading keeps to itself. Nesting is a separate list.
 */
export function settleDone(blocks: Block[], ids: Set<string>): Block[] {
  if (!blocks.some((b) => ids.has(b.id))) return blocks
  const out: Block[] = []
  let i = 0
  while (i < blocks.length) {
    if (blocks[i].type !== 'todo') {
      out.push(blocks[i])
      i++
      continue
    }
    let j = i
    while (j < blocks.length && blocks[j].type === 'todo') j++
    out.push(...settleRun(blocks.slice(i, j), ids))
    i = j
  }
  return out
}

function settleRun(run: Block[], ids: Set<string>): Block[] {
  const moved = run.filter((b) => ids.has(b.id))
  if (!moved.length) return run
  const rest = run.filter((b) => !ids.has(b.id))
  const risen = moved.filter((b) => b.done)
  const dropped = moved.filter((b) => !b.done)
  let lead = 0
  while (lead < rest.length && rest[lead].done) lead++
  return [...risen, ...rest.slice(0, lead), ...dropped, ...rest.slice(lead)]
}
