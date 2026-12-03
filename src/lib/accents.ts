/** Accent presets; a custom #rrggbb from the colour picker works too. */
export const ACCENTS = [
  { id: 'iris', color: '#5b5bd6' },
  { id: 'teal', color: '#12a594' },
  { id: 'green', color: '#30a46c' },
  { id: 'amber', color: '#d97706' },
  { id: 'rose', color: '#e93d82' },
  { id: 'graphite', color: '#5c5c66' },
]

/** True for a custom accent stored as #rrggbb (what the color input produces). */
export const isHexColor = (v: string): boolean => /^#[0-9a-f]{6}$/i.test(v)
