import type { CompressStats } from './compressPdf';

export type CompressRequest =
  | { id: number; bytes: ArrayBuffer; mode: 'level'; level: number }
  | { id: number; bytes: ArrayBuffer; mode: 'target'; target: number };

export type CompressReply =
  | { id: number; type: 'progress'; pass: number; passes: number; done: number; total: number }
  | {
      id: number;
      type: 'done';
      bytes: ArrayBuffer;
      level: number;
      fits: boolean;
      stats: CompressStats;
    }
  | { id: number; type: 'error'; error: string };
