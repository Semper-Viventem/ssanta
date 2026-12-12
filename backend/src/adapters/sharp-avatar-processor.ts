import {
  AVATAR_MAX_INPUT_PIXELS,
  AVATAR_OUTPUT_SIZE_PX,
  AVATAR_OUTPUT_WEBP_QUALITY,
} from '@ssanta/shared';
import sharp, { type Metadata } from 'sharp';
import { AppError, avatarInvalidImageError } from '../application/app-error.js';
import type { AvatarImageProcessor } from '../ports/avatar-image-processor.js';

const SHARP_CONCURRENCY = 1;
const MIN_IMAGE_DIMENSION = 1;
const ALLOWED_DECODED_FORMATS: ReadonlySet<string> = new Set(['jpeg', 'png', 'webp']);

const SHARP_INPUT_OPTIONS = {
  limitInputPixels: AVATAR_MAX_INPUT_PIXELS,
  animated: false,
} as const;

sharp.cache(false);
sharp.concurrency(SHARP_CONCURRENCY);

function assertValidDecodedMetadata(metadata: Metadata): void {
  const { format, width, height } = metadata;
  if (format === undefined || !ALLOWED_DECODED_FORMATS.has(format)) {
    throw avatarInvalidImageError();
  }
  const hasValidDimensions =
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= MIN_IMAGE_DIMENSION &&
    height >= MIN_IMAGE_DIMENSION &&
    width * height <= AVATAR_MAX_INPUT_PIXELS;
  if (!hasValidDimensions) {
    throw avatarInvalidImageError();
  }
}

export class SharpAvatarProcessor implements AvatarImageProcessor {
  public async normalizeAvatar(input: Buffer): Promise<Buffer> {
    if (input.length === 0) {
      throw avatarInvalidImageError();
    }
    try {
      const metadata = await sharp(input, SHARP_INPUT_OPTIONS).metadata();
      assertValidDecodedMetadata(metadata);
      return await sharp(input, SHARP_INPUT_OPTIONS)
        .rotate()
        .resize(AVATAR_OUTPUT_SIZE_PX, AVATAR_OUTPUT_SIZE_PX, {
          fit: 'cover',
          position: 'centre',
        })
        .webp({ quality: AVATAR_OUTPUT_WEBP_QUALITY })
        .toBuffer();
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      throw avatarInvalidImageError();
    }
  }
}
