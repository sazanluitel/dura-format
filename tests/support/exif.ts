/** Builds small EXIF (TIFF) blocks for tests, little- or big-endian. */
export interface TagSpec {
  tag: number;
  /** 2 ASCII, 3 SHORT, 4 LONG, 5 RATIONAL. */
  type: 2 | 3 | 4 | 5;
  value: string | number | number[] | [number, number][];
}

export interface ExifSpec {
  ifd0: TagSpec[];
  exif?: TagSpec[];
  gps?: TagSpec[];
  bigEndian?: boolean;
}

const SIZE = { 2: 1, 3: 2, 4: 4, 5: 8 } as const;

function encode(t: TagSpec, le: boolean): { count: number; data: Uint8Array } {
  if (t.type === 2) {
    const s = `${t.value as string}\0`;
    return { count: s.length, data: Uint8Array.from(s, (c) => c.charCodeAt(0)) };
  }
  const values = Array.isArray(t.value) ? t.value : [t.value as number];
  const data = new Uint8Array(values.length * SIZE[t.type]);
  const dv = new DataView(data.buffer);
  values.forEach((v, i) => {
    const at = i * SIZE[t.type];
    if (t.type === 5) {
      const [n, d] = v as [number, number];
      dv.setUint32(at, n, le);
      dv.setUint32(at + 4, d, le);
    } else if (t.type === 3) dv.setUint16(at, v as number, le);
    else dv.setUint32(at, v as number, le);
  });
  return { count: values.length, data };
}

export function buildTiff(spec: ExifSpec): Uint8Array {
  const le = !spec.bigEndian;
  const buf = new Uint8Array(4096);
  const dv = new DataView(buf.buffer);
  let end = 8;
  buf.set(le ? [0x49, 0x49] : [0x4d, 0x4d]);
  dv.setUint16(2, 42, le);
  const writeIfd = (tags: TagSpec[]): { start: number; sorted: TagSpec[] } => {
    const start = end;
    const sorted = [...tags].sort((a, b) => a.tag - b.tag);
    end += 2 + sorted.length * 12 + 4;
    dv.setUint16(start, sorted.length, le);
    sorted.forEach((t, i) => {
      const e = start + 2 + i * 12;
      const { count, data } = encode(t, le);
      dv.setUint16(e, t.tag, le);
      dv.setUint16(e + 2, t.type, le);
      dv.setUint32(e + 4, count, le);
      if (data.length <= 4) buf.set(data, e + 8);
      else {
        buf.set(data, end);
        dv.setUint32(e + 8, end, le);
        end += data.length;
      }
    });
    return { start, sorted };
  };
  const ifd0Tags = [...spec.ifd0];
  // Pointer values are filled in once the sub-IFDs are written.
  if (spec.exif) ifd0Tags.push({ tag: 0x8769, type: 4, value: 0 });
  if (spec.gps) ifd0Tags.push({ tag: 0x8825, type: 4, value: 0 });
  const ifd0 = writeIfd(ifd0Tags);
  dv.setUint32(4, ifd0.start, le);
  const point = (tag: number, target: number) => {
    const i = ifd0.sorted.findIndex((t) => t.tag === tag);
    dv.setUint32(ifd0.start + 2 + i * 12 + 8, target, le);
  };
  if (spec.exif) point(0x8769, writeIfd(spec.exif).start);
  if (spec.gps) point(0x8825, writeIfd(spec.gps).start);
  return buf.slice(0, end);
}

/** A JPEG with `tiff` inserted as an APP1 EXIF segment right after the start marker. */
export function withExif(jpeg: Uint8Array, tiff: Uint8Array): Uint8Array {
  const len = tiff.length + 8;
  const app1 = [0xff, 0xe1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0];
  return Uint8Array.from([...jpeg.subarray(0, 2), ...app1, ...tiff, ...jpeg.subarray(2)]);
}

/** A sample camera photo's EXIF: Kathmandu, Durbar Square. */
export const SAMPLE_EXIF: ExifSpec = {
  ifd0: [
    { tag: 0x010f, type: 2, value: 'Canon' },
    { tag: 0x0110, type: 2, value: 'Canon EOS R6' },
    { tag: 0x0112, type: 3, value: 1 },
  ],
  exif: [
    { tag: 0x829a, type: 5, value: [[1, 250]] },
    { tag: 0x829d, type: 5, value: [[28, 10]] },
    { tag: 0x8827, type: 3, value: 400 },
    { tag: 0x9003, type: 2, value: '2026:12:17 14:05:09' },
    { tag: 0x920a, type: 5, value: [[50, 1]] },
    { tag: 0xa434, type: 2, value: 'RF50mm F1.8 STM' },
  ],
  gps: [
    { tag: 1, type: 2, value: 'N' },
    {
      tag: 2,
      type: 5,
      value: [
        [27, 1],
        [42, 1],
        [2040, 100],
      ],
    },
    { tag: 3, type: 2, value: 'E' },
    {
      tag: 4,
      type: 5,
      value: [
        [85, 1],
        [18, 1],
        [3600, 100],
      ],
    },
  ],
};
