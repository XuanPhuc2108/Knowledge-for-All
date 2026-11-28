export type BookCoverTone = 'bright' | 'balanced' | 'dark'

export function classifyBookCoverLuminance(luminance: number): BookCoverTone {
  if (!Number.isFinite(luminance)) return 'balanced'
  if (luminance >= 0.68) return 'bright'
  if (luminance <= 0.24) return 'dark'
  return 'balanced'
}

export function readBookCoverLuminance(image: HTMLImageElement): number | null {
  if (!image.complete || image.naturalWidth === 0 || image.naturalHeight === 0) return null

  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 16
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null

  context.drawImage(image, 0, 0, canvas.width, canvas.height)

  let pixels: ImageData
  try {
    pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'SecurityError') return null
    throw error
  }

  const data = pixels.data
  let luminanceSum = 0
  let alphaSum = 0
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] / 255
    if (alpha < 0.08) continue
    const luminance = (
      0.2126 * data[index]
      + 0.7152 * data[index + 1]
      + 0.0722 * data[index + 2]
    ) / 255
    luminanceSum += luminance * alpha
    alphaSum += alpha
  }

  return alphaSum ? luminanceSum / alphaSum : null
}
