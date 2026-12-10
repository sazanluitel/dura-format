export function precacheFiles(files: string[]): string[];
export function cacheVersion(files: string[], read: (file: string) => Uint8Array): string;
export function renderServiceWorker(template: string, version: string, files: string[]): string;
