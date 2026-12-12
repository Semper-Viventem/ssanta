import { AVATAR_OUTPUT_SIZE_PX } from '@ssanta/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { SharpAvatarProcessor } from '../src/adapters/sharp-avatar-processor.js';
import { AppError } from '../src/application/app-error.js';

const RED_RGBA = { r: 220, g: 30, b: 30, alpha: 1 };
const BLUE_RGBA = { r: 20, g: 70, b: 220, alpha: 1 };

async function createSampleImage(
  width: number,
  height: number,
  format: 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff',
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 4, background: RED_RGBA },
  });
  switch (format) {
    case 'jpeg':
      return base.jpeg().toBuffer();
    case 'png':
      return base.png().toBuffer();
    case 'webp':
      return base.webp().toBuffer();
    case 'gif':
      return base.gif().toBuffer();
    case 'tiff':
      return base.tiff().toBuffer();
  }
}

async function createExifRotatedJpeg(): Promise<Buffer> {
  // Top half red, bottom half blue (40x20), with EXIF Orientation=6 (90° CW) and camera metadata.
  const topHalf = await sharp({
    create: { width: 40, height: 10, channels: 4, background: RED_RGBA },
  })
    .png()
    .toBuffer();
  return sharp({
    create: { width: 40, height: 20, channels: 4, background: BLUE_RGBA },
  })
    .composite([{ input: topHalf, top: 0, left: 0 }])
    .withMetadata({
      orientation: 6,
      exif: {
        IFD0: { Make: 'SecretCameraCorp', Model: 'PrivatePhone-99' },
      },
    })
    .jpeg()
    .toBuffer();
}

async function createAnimatedWebp(): Promise<Buffer> {
  const frame1 = await sharp({
    create: { width: 32, height: 32, channels: 4, background: RED_RGBA },
  })
    .raw()
    .toBuffer();
  const frame2 = await sharp({
    create: { width: 32, height: 32, channels: 4, background: BLUE_RGBA },
  })
    .raw()
    .toBuffer();
  return sharp(Buffer.concat([frame1, frame2]), {
    raw: { width: 32, height: 64, channels: 4, pageHeight: 32 },
  })
    .webp({ loop: 0, delay: [100, 100] })
    .toBuffer();
}

async function createTruncatedCorruptJpeg(): Promise<Buffer> {
  const validJpeg = await createSampleImage(128, 128, 'jpeg');
  // Walk JPEG marker segments through the Start-of-Scan (0xFF 0xDA) header so metadata() succeeds
  // while entropy scan decoding fails in .toBuffer().
  let offset = 2;
  let foundSos = false;
  while (offset + 4 <= validJpeg.length) {
    const marker = validJpeg[offset + 1];
    const segmentLength = validJpeg.readUInt16BE(offset + 2);
    offset += 2 + segmentLength;
    if (marker === 0xda) {
      foundSos = true;
      break;
    }
  }
  if (!foundSos) {
    throw new Error('Expected SOS marker in valid JPEG');
  }
  return Buffer.concat([
    validJpeg.subarray(0, offset),
    Buffer.from([0xff, 0xd0, 0x00, 0xff, 0xc0]),
  ]);
}

describe('SharpAvatarProcessor valid inputs', () => {
  const processor = new SharpAvatarProcessor();

  it.each(['jpeg', 'png', 'webp'] as const)(
    'normalizes %s inputs to 256x256 static WebP',
    async (format) => {
      const input = await createSampleImage(400, 200, format);
      const output = await processor.normalizeAvatar(input);
      const metadata = await sharp(output).metadata();

      expect(output.length).toBeGreaterThan(0);
      expect(metadata.format).toBe('webp');
      expect(metadata.width).toBe(AVATAR_OUTPUT_SIZE_PX);
      expect(metadata.height).toBe(AVATAR_OUTPUT_SIZE_PX);
      expect(metadata.exif).toBeUndefined();
      expect(metadata.icc).toBeUndefined();
    },
  );

  it('auto-orients EXIF-rotated JPEGs and strips all EXIF and GPS metadata', async () => {
    const input = await createExifRotatedJpeg();
    const inputMeta = await sharp(input).metadata();
    expect(inputMeta.orientation).toBe(6);
    expect(inputMeta.exif).toBeDefined();

    const output = await processor.normalizeAvatar(input);
    const outputMeta = await sharp(output).metadata();

    expect(outputMeta.format).toBe('webp');
    expect(outputMeta.width).toBe(AVATAR_OUTPUT_SIZE_PX);
    expect(outputMeta.height).toBe(AVATAR_OUTPUT_SIZE_PX);
    expect(outputMeta.orientation).toBeUndefined();
    expect(outputMeta.exif).toBeUndefined();
    expect(output.toString('latin1')).not.toContain('SecretCameraCorp');
    expect(output.toString('latin1')).not.toContain('PrivatePhone-99');

    // Orientation 6 rotates 90° CW: original top (red) becomes right, original bottom (blue) becomes left.
    const { data, info } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
    const midRow = Math.floor(info.height / 2);
    const leftOffset = (midRow * info.width + 16) * info.channels;
    const rightOffset = (midRow * info.width + (info.width - 16)) * info.channels;
    expect(data[leftOffset + 2]!).toBeGreaterThan(data[leftOffset]!);
    expect(data[rightOffset]!).toBeGreaterThan(data[rightOffset + 2]!);
  });

  it('flattens multi-frame animated WebP inputs into a static 256x256 WebP', async () => {
    const input = await createAnimatedWebp();
    const inputMeta = await sharp(input, { animated: true }).metadata();
    expect(inputMeta.format).toBe('webp');
    expect(inputMeta.pages).toBe(2);

    const output = await processor.normalizeAvatar(input);
    const outputMeta = await sharp(output, { animated: true }).metadata();

    expect(outputMeta.format).toBe('webp');
    expect(outputMeta.width).toBe(AVATAR_OUTPUT_SIZE_PX);
    expect(outputMeta.height).toBe(AVATAR_OUTPUT_SIZE_PX);
    expect(outputMeta.pages === undefined || outputMeta.pages === 1).toBe(true);

    // Frame 0 is red, confirming the first frame was retained.
    const { data } = await sharp(output).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]!).toBeGreaterThan(data[2]!);
  });
});

describe('SharpAvatarProcessor invalid inputs', () => {
  const processor = new SharpAvatarProcessor();

  const expectInvalidImage = async (buffer: Buffer): Promise<void> => {
    const caught = await processor.normalizeAvatar(buffer).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(AppError);
    const appError = caught as AppError;
    expect(appError.statusCode).toBe(400);
    expect(appError.code).toBe('VALIDATION_ERROR');
    expect(appError.messageKey).toBe('errors.avatarInvalidImage');
  };

  it('rejects empty buffers, garbage bytes, HTML, and SVG payloads', async () => {
    await expectInvalidImage(Buffer.alloc(0));
    await expectInvalidImage(Buffer.from('not-an-image-at-all', 'utf8'));
    await expectInvalidImage(Buffer.from('<html><script>alert(1)</script></html>', 'utf8'));
    await expectInvalidImage(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
        'utf8',
      ),
    );
  });

  it('rejects truncated/corrupt JPEGs that pass header inspection but fail pixel decode', async () => {
    const corruptJpeg = await createTruncatedCorruptJpeg();
    const headerMeta = await sharp(corruptJpeg).metadata();
    expect(headerMeta.format).toBe('jpeg');
    await expectInvalidImage(corruptJpeg);
  });

  it('rejects GIF, TIFF, and pixel-bomb images exceeding AVATAR_MAX_INPUT_PIXELS', async () => {
    await expectInvalidImage(await createSampleImage(32, 32, 'gif'));
    await expectInvalidImage(await createSampleImage(32, 32, 'tiff'));

    // 4097 x 4096 = 16,781,312 > 16,777,216 (AVATAR_MAX_INPUT_PIXELS)
    const pixelBomb = await sharp({
      create: { width: 4097, height: 4096, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    await expectInvalidImage(pixelBomb);
  });
});
