/** Points are in PDF points on the displayed (rotated) page, top-left origin. */
export interface InspectRequest {
  scale?: number;
  samples?: { page: number; x: number; y: number; radius?: number }[];
  regions?: { page: number; x: number; y: number; w: number; h: number }[];
}

export interface InspectResult {
  pages: { w: number; h: number; rotate: number }[];
  samples: { mean: [number, number, number]; minLum: number }[];
  /** Number of dark pixels in each requested region. */
  regions: number[];
}
