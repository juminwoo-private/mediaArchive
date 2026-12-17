import sharp from "sharp";

export const MAX_THUMBNAIL_INPUT_BYTES = 12 * 1024 * 1024;

export async function resizeThumbnail(input: Buffer, width: number, preserveLowResolution = false) {
  if (!input.length || input.length > MAX_THUMBNAIL_INPUT_BYTES) return null;
  try {
    const image = sharp(input, { limitInputPixels: 40_000_000 });
    const metadata = await image.metadata();
    if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format) || (metadata.pages ?? 1) > 1) return null;
    // MediaCard compares the actual low-resolution original before offering a quality upgrade.
    if (preserveLowResolution && Math.max(metadata.width ?? 0, metadata.height ?? 0) < 600) return null;
    const sourceWidth = (metadata.orientation ?? 1) >= 5 ? metadata.height : metadata.width;
    if (!sourceWidth || sourceWidth <= width) return null;
    const resized = await image.autoOrient().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
    return resized.length < input.length ? resized : null;
  } catch {
    return null;
  }
}
