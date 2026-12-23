import { WISHLIST_PHOTO_MAX_DIMENSION_PX } from '@ssanta/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { SharpWishlistPhotoProcessor } from '../src/adapters/sharp-wishlist-photo-processor.js';
import { AppError } from '../src/application/app-error.js';

const RED = { r: 220, g: 30, b: 30, alpha: 1 };
const BLUE = { r: 20, g: 70, b: 220, alpha: 1 };
const solid = (width: number, height: number, background = RED) =>
  sharp({ create: { width, height, channels: 4, background } });
const makeImg = (w: number, h: number, fmt: 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff') =>
  solid(w, h)[fmt]().toBuffer();

async function makeCorruptJpeg(): Promise<Buffer> {
  const jpg = await makeImg(128, 128, 'jpeg');
  for (let i = 2; i + 4 <= jpg.length;) {
    const marker = jpg[i + 1];
    i += 2 + jpg.readUInt16BE(i + 2);
    if (marker === 0xda) {
      return Buffer.concat([jpg.subarray(0, i), Buffer.from([0xff, 0xd0, 0x00, 0xff, 0xc0])]);
    }
  }
  throw new Error('Expected SOS marker');
}

describe('SharpWishlistPhotoProcessor', () => {
  const processor = new SharpWishlistPhotoProcessor();

  it.each([
    ['jpeg', 2400, 1200, WISHLIST_PHOTO_MAX_DIMENSION_PX, 800],
    ['png', 1200, 2400, 800, WISHLIST_PHOTO_MAX_DIMENSION_PX],
    ['webp', 400, 300, 400, 300],
  ] as const)('normalizes %s (%dx%d -> %dx%d) without enlargement', async (fmt, w, h, ow, oh) => {
    const out = await processor.normalizeWishlistPhoto(await makeImg(w, h, fmt));
    const meta = await sharp(out.buffer).metadata();
    expect([out.width, out.height, meta.format, meta.width, meta.height]).toEqual([
      ow,
      oh,
      'webp',
      ow,
      oh,
    ]);
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
  });

  it('auto-orients EXIF-rotated JPEGs, strips EXIF, and flattens animated WebP', async () => {
    const top = await solid(40, 10, RED).png().toBuffer();
    const exifJpeg = await solid(40, 20, BLUE)
      .composite([{ input: top, top: 0, left: 0 }])
      .withMetadata({
        orientation: 6,
        exif: { IFD0: { Make: 'SecretCameraCorp', Model: 'PrivatePhone-99' } },
      })
      .jpeg()
      .toBuffer();
    const rot = await processor.normalizeWishlistPhoto(exifJpeg);
    const rotMeta = await sharp(rot.buffer).metadata();
    expect([rot.width, rot.height, rotMeta.format]).toEqual([20, 40, 'webp']);
    expect(rotMeta.orientation).toBeUndefined();
    expect(rotMeta.exif).toBeUndefined();
    expect(rot.buffer.toString('latin1')).not.toContain('SecretCameraCorp');

    const { data, info } = await sharp(rot.buffer).raw().toBuffer({ resolveWithObject: true });
    const row = Math.floor(info.height / 2) * info.width;
    expect(data[(row + 2) * info.channels + 2]!).toBeGreaterThan(data[(row + 2) * info.channels]!);
    expect(data[(row + info.width - 3) * info.channels]!).toBeGreaterThan(
      data[(row + info.width - 3) * info.channels + 2]!,
    );

    const f1 = await solid(48, 32, RED).raw().toBuffer();
    const f2 = await solid(48, 32, BLUE).raw().toBuffer();
    const animWebp = await sharp(Buffer.concat([f1, f2]), {
      raw: { width: 48, height: 64, channels: 4, pageHeight: 32 },
    })
      .webp({ loop: 0, delay: [100, 100] })
      .toBuffer();
    const anim = await processor.normalizeWishlistPhoto(animWebp);
    const animMeta = await sharp(anim.buffer, { animated: true }).metadata();
    expect([anim.width, anim.height, animMeta.format]).toEqual([48, 32, 'webp']);
    expect(animMeta.pages === undefined || animMeta.pages === 1).toBe(true);
  });

  it('rejects empty, corrupt, HTML, SVG, GIF, TIFF, and >25MP pixel bombs', async () => {
    const bomb = await sharp({
      create: { width: 5001, height: 5000, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const badInputs = [
      Buffer.alloc(0),
      Buffer.from('not-an-image', 'utf8'),
      Buffer.from('<html><script>alert(1)</script></html>', 'utf8'),
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>', 'utf8'),
      await makeCorruptJpeg(),
      await makeImg(32, 32, 'gif'),
      await makeImg(32, 32, 'tiff'),
      bomb,
    ];
    for (const buf of badInputs) {
      const err = (await processor
        .normalizeWishlistPhoto(buf)
        .catch((e: unknown) => e)) as AppError;
      expect(err).toBeInstanceOf(AppError);
      expect([err.statusCode, err.code, err.messageKey]).toEqual([
        400,
        'VALIDATION_ERROR',
        'errors.wishlistPhotoInvalidImage',
      ]);
    }
  });
});
