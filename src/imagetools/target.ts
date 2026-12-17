/**
 * Finds the best picture that fits under a size limit. Lossy formats: the highest quality that fits; if even
 * the lowest acceptable quality is too large, the picture is made smaller and the search runs again.
 * Lossless PNG can only shrink by getting smaller in pixels.
 */
export interface Encoded {
  size: number;
}

export interface TargetResult<T extends Encoded> {
  result: T;
  quality: number;
  /** 1 = the requested pixel size; below 1 = made smaller to fit. */
  scale: number;
  fits: boolean;
}

export interface TargetOptions {
  lossy: boolean;
  /** Below this, photos get blocky; smaller pixels look better than that. */
  minQuality?: number;
  maxQuality?: number;
  maxRounds?: number;
  /** Long side in pixels at scale 1; the search never goes below MIN_SIDE. */
  longSide: number;
  cancelled?: () => boolean;
  progress?: (step: number) => void;
}

export const MIN_SIDE = 32;

export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export async function fitToTarget<T extends Encoded>(
  encode: (quality: number, scale: number) => Promise<T>,
  target: number,
  o: TargetOptions,
): Promise<TargetResult<T>> {
  const minQ = o.minQuality ?? 30;
  const maxQ = o.maxQuality ?? 92;
  const rounds = o.maxRounds ?? 5;
  let step = 0;
  const run = async (q: number, scale: number): Promise<T> => {
    if (o.cancelled?.()) throw new Cancelled();
    o.progress?.(++step);
    return encode(q, scale);
  };
  let scale = 1;
  let smallest: TargetResult<T> | null = null;
  const keepSmallest = (r: T, quality: number) => {
    if (!smallest || r.size < smallest.result.size)
      smallest = { result: r, quality, scale, fits: r.size <= target };
  };
  for (let round = 0; round < rounds; round++) {
    const q0 = o.lossy ? maxQ : 100;
    const top = await run(q0, scale);
    keepSmallest(top, q0);
    if (top.size <= target) return { result: top, quality: q0, scale, fits: true };
    let tooBig = top.size;
    if (o.lossy) {
      const low = await run(minQ, scale);
      keepSmallest(low, minQ);
      if (low.size <= target) {
        let best = { r: low, q: minQ };
        let lo = minQ + 1;
        let hi = maxQ - 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const r = await run(mid, scale);
          if (r.size <= target) {
            best = { r, q: mid };
            lo = mid + 1;
          } else hi = mid - 1;
        }
        return { result: best.r, quality: best.q, scale, fits: true };
      }
      tooBig = low.size;
    }
    // File size grows roughly with the pixel count, so shrink both sides by the square root, with a margin.
    const next = scale * Math.sqrt(target / tooBig) * 0.92;
    if (next * o.longSide < MIN_SIDE) break;
    scale = next;
  }
  return smallest!;
}
