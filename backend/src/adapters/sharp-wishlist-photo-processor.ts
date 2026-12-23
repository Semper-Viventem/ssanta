import {
  WISHLIST_PHOTO_MAX_DIMENSION_PX,
  WISHLIST_PHOTO_MAX_INPUT_PIXELS,
  WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY,
} from '@ssanta/shared';
import sharp, { type Metadata } from 'sharp';
import { AppError, validationError } from '../application/app-error.js';
import type {
  NormalizedWishlistPhoto,
  WishlistPhotoImageProcessor,
} from '../ports/wishlist-photo-image-processor.js';

const SHARP_CONCURRENCY = 1;
const MIN_IMAGE_DIMENSION = 1;
const ALLOWED_DECODED_FORMATS: ReadonlySet<string> = new Set(['jpeg', 'png', 'webp']);

const SHARP_INPUT_OPTIONS = {
  limitInputPixels: WISHLIST_PHOTO_MAX_INPUT_PIXELS,
  animated: false,
} as const;

sharp.cache(false);
sharp.concurrency(SHARP_CONCURRENCY);

function createInvalidPhotoError(): AppError {
  return validationError('errors.wishlistPhotoInvalidImage');
}

function assertValidDecodedMetadata(metadata: Metadata): void {
  const { format, width, height } = metadata;
  if (format === undefined || !ALLOWED_DECODED_FORMATS.has(format)) {
    throw createInvalidPhotoError();
  }
  const hasValidDimensions =
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= MIN_IMAGE_DIMENSION &&
    height >= MIN_IMAGE_DIMENSION &&
    width * height <= WISHLIST_PHOTO_MAX_INPUT_PIXELS;
  if (!hasValidDimensions) {
    throw createInvalidPhotoError();
  }
}

function assertValidOutputDimensions(width: number, height: number): void {
  const isValid =
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width >= MIN_IMAGE_DIMENSION &&
    height >= MIN_IMAGE_DIMENSION &&
    width <= WISHLIST_PHOTO_MAX_DIMENSION_PX &&
    height <= WISHLIST_PHOTO_MAX_DIMENSION_PX;
  if (!isValid) {
    throw createInvalidPhotoError();
  }
}

export class SharpWishlistPhotoProcessor implements WishlistPhotoImageProcessor {
  public async normalizeWishlistPhoto(input: Buffer): Promise<NormalizedWishlistPhoto> {
    if (input.length === 0) {
      throw createInvalidPhotoError();
    }
    try {
      const metadata = await sharp(input, SHARP_INPUT_OPTIONS).metadata();
      assertValidDecodedMetadata(metadata);
      const { data, info } = await sharp(input, SHARP_INPUT_OPTIONS)
        .rotate()
        .resize(WISHLIST_PHOTO_MAX_DIMENSION_PX, WISHLIST_PHOTO_MAX_DIMENSION_PX, {
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: WISHLIST_PHOTO_OUTPUT_WEBP_QUALITY })
        .toBuffer({ resolveWithObject: true });
      assertValidOutputDimensions(info.width, info.height);
      return { buffer: data, width: info.width, height: info.height };
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      throw createInvalidPhotoError();
    }
  }
}
