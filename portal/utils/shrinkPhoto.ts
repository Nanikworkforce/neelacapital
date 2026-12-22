/** Longest side kept. Plenty to see a leak, and about 20 times smaller than a phone photo. */
const MAX_SIDE = 1600;

export const MAX_MAINTENANCE_PHOTOS = 6;

export function fitWithin(width: number, height: number, max = MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Phone photo -> small JPEG data URL. Throws when the browser cannot read the file (e.g. HEIC on Windows). */
export async function shrinkPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const size = fitWithin(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no canvas');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(image, 0, 0, size.width, size.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    throw new Error(`"${file.name}" could not be read as a photo. Please use a JPG or PNG.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
