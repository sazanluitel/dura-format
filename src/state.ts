export type Unit = 'mm' | 'cm';
export type DrawTool = 'pen' | 'hl' | 'line' | 'arrow' | 'rect' | 'eraser';
export type Tool = 'select' | 'text' | DrawTool;
export type FontKey = 'sans' | 'serif' | 'hand';
export type Point = [number, number];

export const DRAW_TOOLS: readonly DrawTool[] = ['pen', 'hl', 'line', 'arrow', 'rect', 'eraser'];
export const COLORS: readonly string[] = ['#111111', '#1d3fb8', '#c81e1e', '#15803d', '#facc15'];
export const FONTS: Record<FontKey, string> = {
  sans: "Inter,'Noto Sans Devanagari',system-ui,sans-serif",
  serif: "Georgia,'Noto Sans Devanagari',serif",
  hand: "Caveat,'Noto Sans Devanagari',cursive",
};
export const MIN_SCALE = 0.5;
export const MAX_SCALE = 3;
export const DEFAULT_SCALE = 1.3;
/** Zoom of the Multi page view: page previews are drawn at this many pixels per point (A4 at 0.3 is 179 px wide). */
export const GRID_MIN_SCALE = 0.1;
export const GRID_MAX_SCALE = 0.6;
export const GRID_DEFAULT_SCALE = 0.3;

export const isDrawTool = (t: string): t is DrawTool => (DRAW_TOOLS as readonly string[]).includes(t);

/** An image in the library. Sizes are in millimetres. */
export interface Asset {
  id: string;
  name: string;
  /** The original uploaded file. */
  blob: Blob | null;
  /** Processed PNG (scaled, transparent margins trimmed) used on screen and in the export. */
  out: string | null;
  w: number | null;
  h: number | null;
  ratio: number;
  pos: number;
}

/** Positions and sizes are in PDF points from the top-left of the displayed page. */
interface ItemBase {
  id: number;
  p: number;
  r: number;
  x: number;
  y: number;
  w?: number;
  h?: number;
}
export interface ImageItem extends ItemBase {
  kind: 'img';
  t: string;
}
export interface TextItem extends ItemBase {
  kind: 'text';
  text: string;
  fs: number;
  color: string;
  font: FontKey;
  bold: boolean;
}
export type Item = ImageItem | TextItem;

export interface Stroke {
  p: number;
  tool: DrawTool;
  c: string;
  w: number;
  pts: Point[];
}

/** Displayed page size in points, after the page's own and the user's rotation. */
export interface PageSize {
  w: number;
  h: number;
}

export interface AppState {
  /** File name of the first opened PDF; saved files are named after it. */
  name: string;
  /** Indexed by page key (see document/sources.ts). */
  pages: PageSize[];
  scale: number;
  items: Item[];
  strokes: Stroke[];
  cur: Stroke | null;
  sel: number | null;
  place: string | null;
  pendingPlace: string | null;
  /** The carried image stays after placing (double-clicked in the library) instead of being placed once. */
  placeKeep: boolean;
  /** Last image carried or placed; right-click on a page places it again. Kept in memory only. */
  lastUsed: string | null;
  edit: string | null;
  q: string;
  uid: number;
  unit: Unit;
  tool: Tool;
  color: string;
  sz: Record<DrawTool, number>;
  fs: number;
  font: FontKey;
  bold: boolean;
  editing: number | null;
  a: Record<string, Asset>;
  order: string[];
  /** Display order of pages, as page keys. Deleted pages are only removed from here. */
  pord: number[];
  /** Rotation added by the user per page key: 0, 90, 180 or 270. */
  prot: number[];
}

export const S: AppState = {
  name: 'document.pdf',
  pages: [],
  scale: DEFAULT_SCALE,
  items: [],
  strokes: [],
  cur: null,
  sel: null,
  place: null,
  pendingPlace: null,
  placeKeep: false,
  lastUsed: null,
  edit: null,
  q: '',
  uid: 1,
  unit: 'mm',
  tool: 'select',
  color: '#111111',
  sz: { pen: 2, hl: 14, line: 2, arrow: 2, rect: 2, eraser: 16 },
  fs: 14,
  font: 'sans',
  bold: false,
  editing: null,
  a: {},
  order: [],
  pord: [],
  prot: [],
};

export const selectedItem = (): Item | undefined => S.items.find((i) => i.id === S.sel);
