/** A key event as React or the DOM hands it over. */
interface KeyLike {
  key: string
  keyCode?: number
  isComposing?: boolean
  nativeEvent?: { isComposing?: boolean }
}

/**
 * True while an input method is composing text (Japanese, Chinese, Korean and others): keys pressed
 * then belong to the composition, not to the app. Safari ends the composition before it delivers the
 * confirming Enter, so `isComposing` is already false there; that keydown still reports keyCode 229.
 */
export const composing = (e: KeyLike): boolean => !!(e.isComposing || e.nativeEvent?.isComposing || e.keyCode === 229)

/** Enter pressed to act (submit, split a line, pick a row), not to confirm a composition. */
export const isEnter = (e: KeyLike): boolean => e.key === 'Enter' && !composing(e)
