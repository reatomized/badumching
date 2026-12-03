import { atom } from '@reatom/core'
import { normalizeUrl } from '../lib/text'
import { COLORS, anchorAt, editableHost, editableRange, exec, restoreRange, toggleCode } from '../lib/format'
import { isEnter } from '../lib/keys'
import { all, listen } from './dom'
import { keyed } from './each'

/**
 * Floating bold/italic/underline/strike/code/link/colour bar shown over a text selection in any
 * block outside a page: pages have a toolbar of their own pinned above the text.
 */
export function FormatToolbar() {
  const pos = atom<{ x: number; y: number } | null>(null, 'fmt.pos')
  // Open link field: the URL being typed, and whether the selection already sat in a link.
  const link = atom<{ url: string; existing: boolean } | null>(null, 'fmt.link')
  // The text selection, kept while the URL field has focus so it can be put back.
  let savedRange: Range | null = null

  const onSelectionChange = () => {
    // While the URL field owns focus the document selection sits in it; keep the bar where it was.
    if (link() !== null) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return pos.set(null)
    const host = editableHost(sel.anchorNode)
    if (!host || host.closest('.doc-body')) return pos.set(null)
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return pos.set(null)
    pos.set({ x: rect.left + rect.width / 2, y: rect.top })
  }

  const openLink = () => {
    const at = editableRange()
    if (!at) return
    const range = at.range.cloneRange()
    const anchor = anchorAt(range.startContainer)
    // Editing an existing link acts on the whole link, not just the part that was selected.
    if (anchor && at.host.contains(anchor)) range.selectNodeContents(anchor)
    savedRange = range
    link.set({ url: anchor?.getAttribute('href') ?? '', existing: !!anchor })
  }

  const cmd = (name: string, value?: string) => (e: Event) => {
    // mousedown + preventDefault keeps the text selection alive.
    e.preventDefault()
    exec(name, value)
  }
  const applyLink = () => {
    const url = normalizeUrl(link()?.url ?? '')
    restoreRange(savedRange)
    if (url) exec('createLink', url)
    else exec('unlink')
    link.set(null)
  }
  const removeLink = () => {
    restoreRange(savedRange)
    exec('unlink')
    link.set(null)
  }
  const cancelLink = () => {
    restoreRange(savedRange)
    link.set(null)
  }

  return (
    <div
      style={{ display: 'contents' }}
      ref={() =>
        all(
          listen(document, 'selectionchange', onSelectionChange),
          // ⌘K / Ctrl+K on a selection opens the link field.
          listen(document, 'keydown', (e) => {
            if (!pos() || link()) return
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
              e.preventDefault()
              openLink()
            }
          }),
        )
      }
    >
      {keyed(
        () => (pos() ? (link() ? 'link' : 'bar') : 'none'),
        (shape) => {
          if (shape === 'none') return null
          return (
            <div class="fmt-bar" style={() => ({ left: `${pos()?.x ?? 0}px`, top: `${pos()?.y ?? 0}px` })} on:mousedown={(e) => e.preventDefault()}>
              {shape === 'link' ? (
                <div class="fmt-link">
                  <input
                    ref={(el: HTMLInputElement) => queueMicrotask(() => el.select())}
                    prop:value={link()?.url ?? ''}
                    placeholder="Paste or type a link"
                    spellcheck={false}
                    // Let the field take focus; the bar's mousedown guard would otherwise block it.
                    on:mousedown={(e) => e.stopPropagation()}
                    on:input={(e) => link.set({ ...link()!, url: e.currentTarget.value })}
                    on:keydown={(e) => {
                      if (isEnter(e)) {
                        e.preventDefault()
                        applyLink()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        cancelLink()
                      }
                    }}
                    on:blur={() => link.set(null)}
                  />
                  <button
                    class="apply"
                    on:mousedown={(e) => {
                      e.preventDefault()
                      applyLink()
                    }}
                  >
                    {link()?.existing ? 'Update' : 'Link'}
                  </button>
                  {link()?.existing ? (
                    <button
                      on:mousedown={(e) => {
                        e.preventDefault()
                        removeLink()
                      }}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              ) : (
                <>
                  <button title="Bold (⌘B)" on:mousedown={cmd('bold')}>
                    <b>B</b>
                  </button>
                  <button title="Italic (⌘I)" on:mousedown={cmd('italic')}>
                    <i>i</i>
                  </button>
                  <button title="Underline (⌘U)" on:mousedown={cmd('underline')}>
                    <u>U</u>
                  </button>
                  <button title="Strikethrough" on:mousedown={cmd('strikeThrough')}>
                    <s>S</s>
                  </button>
                  <button
                    title="Code"
                    on:mousedown={(e) => {
                      e.preventDefault()
                      toggleCode()
                    }}
                  >
                    <code>&lt;&gt;</code>
                  </button>
                  <button
                    title="Link (⌘K)"
                    on:mousedown={(e) => {
                      e.preventDefault()
                      openLink()
                    }}
                  >
                    <svg:svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <svg:path d="M6.5 9.5a3 3 0 0 0 4.2.2l2-2a3 3 0 0 0-4.2-4.2l-1 1" />
                      <svg:path d="M9.5 6.5a3 3 0 0 0-4.2-.2l-2 2a3 3 0 0 0 4.2 4.2l1-1" />
                    </svg:svg>
                  </button>
                  <span class="fmt-sep" />
                  {COLORS.map((c) => (
                    <button class="fmt-color" title={c.name} style={{ color: c.value === 'inherit' ? 'var(--text)' : c.value }} on:mousedown={cmd('foreColor', c.value)}>
                      A
                    </button>
                  ))}
                </>
              )}
            </div>
          )
        },
        'fmt.shape',
      )}
    </div>
  )
}
