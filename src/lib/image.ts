// Compresses an uploaded student photo in the browser to roughly 300 KB or
// less, resizing the longest edge to a sensible maximum for on-screen display.

export interface CompressedImage {
  blob: Blob
  dataUrl: string
}

export async function compressImage(
  file: File,
  maxBytes = 300 * 1024,
  maxDimension = 900
): Promise<CompressedImage> {
  const dataUrl = await readAsDataUrl(file)
  const img = await loadImage(dataUrl)

  let { width, height } = img
  if (width > maxDimension || height > maxDimension) {
    const scale = maxDimension / Math.max(width, height)
    width = Math.round(width * scale)
    height = Math.round(height * scale)
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return { blob: file, dataUrl }
  }
  ctx.drawImage(img, 0, 0, width, height)

  // Step the JPEG quality down until the file fits under maxBytes.
  let quality = 0.85
  let blob = await toBlob(canvas, quality)
  while (blob && blob.size > maxBytes && quality > 0.4) {
    quality -= 0.1
    blob = await toBlob(canvas, quality)
  }

  if (!blob) {
    return { blob: file, dataUrl }
  }

  const compressedDataUrl = await readBlobAsDataUrl(blob)
  return { blob, dataUrl: compressedDataUrl }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not read the selected image.'))
    img.src = src
  })
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality)
  })
}
