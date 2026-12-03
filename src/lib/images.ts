/**
 * Pictures that come in from a file picker, a paste or a drop, made light enough to live in the
 * document and load fast on a phone: decoded, turned the right way up, drawn no larger than the
 * screen will ever show them, and encoded as WebP (JPEG or PNG where WebP can't be written) inside
 * a byte budget. The decode and the encode both run off the main thread, so the page stays
 * responsive while a big photo is prepared. Re-encoding also drops camera metadata, location included.
 */

export interface ImageProfile {
  /** The longest side, in pixels. */
  maxEdge: number
  /** A ceiling on the encoded picture's bytes, not a target: quality eases a little first, then size. */
  budget: number
}

/** A picture on a page: shown up to ~1000px wide, so 2000px stays sharp on a 2× screen. */
export const PHOTO: ImageProfile = { maxEdge: 2000, budget: 600_000 }
/** A cover: a wide banner cropped to 180px tall, so width is what matters; 2400px covers a 2× laptop. */
export const COVER: ImageProfile = { maxEdge: 2400, budget: 700_000 }

/** Vectors and animations pass through untouched; a canvas would flatten them. */
const AS_IS = new Set(['image/svg+xml', 'image/gif'])

export const imageFiles = (dt: DataTransfer | null): File[] =>
  dt ? [...dt.files].filter((f) => f.type.startsWith('image/')) : []

const readAsDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

/** How many bytes a data URL's picture takes, without decoding it. */
export function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return 0
  const b64 = dataUrl.length - comma - 1
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0
  return Math.floor((b64 * 3) / 4) - padding
}

/** True for an embedded picture heavier than its profile allows. */
export const isHeavy = (dataUrl: string | undefined, profile: ImageProfile): boolean =>
  !!dataUrl && dataUrl.startsWith('data:') && !AS_IS.has(mimeOf(dataUrl)) && dataUrlBytes(dataUrl) > profile.budget

const mimeOf = (dataUrl: string): string => /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? ''

let webp: boolean | undefined
/** Whether this browser can write WebP from a canvas (every current one can; older Safari cannot). */
function canWriteWebp(): boolean {
  if (webp === undefined) {
    const c = document.createElement('canvas')
    c.width = c.height = 1
    webp = c.toDataURL('image/webp').startsWith('data:image/webp')
  }
  return webp
}

/** True when any pixel of a small rendition is see-through: a 48px thumbnail is enough to tell. */
function hasTransparency(bitmap: ImageBitmap): boolean {
  const ctx = draw(bitmap, 48 / Math.max(bitmap.width, bitmap.height)).getContext('2d')!
  const { data } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true
  return false
}

/** The bitmap drawn at `scale`, smoothly. */
function draw(bitmap: ImageBitmap, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** The canvas encoded as `type`, off the main thread where the browser allows (toBlob), as a data URL. */
async function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<string> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
  return blob && blob.type === type ? readAsDataUrl(blob) : canvas.toDataURL(type, quality)
}

/**
 * A picture ready to keep in the document, as a data URL. Small originals that already fit the
 * profile are kept as they are; everything else is re-encoded within the budget.
 */
export async function optimizeImage(file: Blob, profile: ImageProfile = PHOTO): Promise<string> {
  if (AS_IS.has(file.type)) return readAsDataUrl(file)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    return readAsDataUrl(file)
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height)
    if (file.size <= profile.budget && longest <= profile.maxEdge && file.type !== 'image/png') return readAsDataUrl(file)

    let scale = Math.min(1, profile.maxEdge / longest)
    // Only a PNG or WebP source can carry transparency; JPEGs never do.
    const alpha = (file.type === 'image/png' || file.type === 'image/webp') && hasTransparency(bitmap)
    const type = canWriteWebp() ? 'image/webp' : alpha ? 'image/png' : 'image/jpeg'
    // 0.9 is where WebP and JPEG stop being distinguishable from the original by eye; it never
    // goes below 0.8. Past that, a picture over the ceiling gives up pixels rather than quality.
    let quality = 0.9
    let canvas = draw(bitmap, scale)
    let out = await encode(canvas, type, quality)
    for (let round = 0; dataUrlBytes(out) > profile.budget && round < 8; round++) {
      if (type !== 'image/png' && quality > 0.8) quality = Math.round((quality - 0.05) * 100) / 100
      else {
        scale *= 0.85
        canvas = draw(bitmap, scale)
      }
      out = await encode(canvas, type, quality)
    }
    // A small original the re-encode only made heavier stays as it was.
    if (!alpha && file.size < dataUrlBytes(out) && longest <= profile.maxEdge) return readAsDataUrl(file)
    return out
  } finally {
    bitmap.close()
  }
}

/** A page picture from a file: the same thing, with the photo profile. */
export const fileToDataUrl = (file: File): Promise<string> => optimizeImage(file, PHOTO)

/** The bytes behind a data URL, as a Blob with its type. */
export function blobFromDataUrl(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const mime = mimeOf(dataUrl) || 'image/jpeg'
  const bin = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

/** An embedded picture brought within its profile, or the same string when it already fits. */
export async function slimDataUrl(dataUrl: string, profile: ImageProfile): Promise<string> {
  if (!isHeavy(dataUrl, profile)) return dataUrl
  try {
    const out = await optimizeImage(blobFromDataUrl(dataUrl), profile)
    return dataUrlBytes(out) < dataUrlBytes(dataUrl) ? out : dataUrl
  } catch {
    return dataUrl
  }
}
