/**
 * Packs PNG images into one Windows .ico file. Windows Vista and later read PNG-encoded icon entries, so
 * no bitmap conversion is needed. `images` is a list of { size, png } with size 1..256.
 */
export function buildIco(images) {
  if (!Array.isArray(images) || images.length === 0) throw new Error('an icon needs at least one image');
  if (images.length > 0xffff) throw new Error('too many images for one icon');
  const seen = new Set();
  for (const { size, png } of images) {
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error(`invalid icon size: ${size}`);
    if (seen.has(size)) throw new Error(`duplicate icon size: ${size}`);
    seen.add(size);
    if (!(png instanceof Uint8Array) || !isPng(png)) throw new Error(`image ${size} is not a PNG`);
  }

  const headerSize = 6 + 16 * images.length;
  const total = headerSize + images.reduce((n, { png }) => n + png.length, 0);
  const out = Buffer.alloc(total);
  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(images.length, 4);

  let offset = headerSize;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    // A width or height of 0 means 256: the field is one byte.
    out.writeUInt8(size === 256 ? 0 : size, entry);
    out.writeUInt8(size === 256 ? 0 : size, entry + 1);
    out.writeUInt8(0, entry + 2);
    out.writeUInt8(0, entry + 3);
    out.writeUInt16LE(1, entry + 4);
    out.writeUInt16LE(32, entry + 6);
    out.writeUInt32LE(png.length, entry + 8);
    out.writeUInt32LE(offset, entry + 12);
    out.set(png, offset);
    offset += png.length;
  });
  return out;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPng(bytes) {
  return bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}
