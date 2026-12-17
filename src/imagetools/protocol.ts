import type { OutFormat, ToolSettings } from './options';
import type { CropRect } from './crop';

export interface EncodeRequest {
  id: number;
  /** Same key, same picture: the worker reuses its decoded copy. */
  sourceKey: string;
  /** The file, for formats the worker can decode itself. */
  bytes?: ArrayBuffer;
  mime: string;
  /** SVG cannot be decoded in a worker; the page draws it and sends the pixels. */
  pixels?: ImageData;
  turns: number;
  flipX: boolean;
  flipY: boolean;
  /** Part of the turned picture to keep, as fractions; none = all of it. */
  crop?: CropRect;
  /** The user's resize choice, applied to the turned picture. */
  resize: Pick<ToolSettings, 'resize' | 'long' | 'percent'>;
  /** Extra shrinking from the size-limit search; 1 = none. */
  scale: number;
  format: OutFormat;
  quality: number;
}

export type WorkerReply =
  | { id: number; ok: true; bytes: ArrayBuffer; width: number; height: number }
  | { id: number; ok: false; error: string };
