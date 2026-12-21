export function parseVersion(v: string): [number, number, number] | null;
export function nextVersion(base: string, tags: string[], bump: 'auto' | 'patch' | 'minor' | 'major'): string;
export function setCargoTomlVersion(text: string, version: string): string;
export function setCargoLockVersion(text: string, crate: string, version: string): string;
