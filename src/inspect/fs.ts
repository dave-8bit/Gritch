import fs from 'fs';
import path from 'path';

/** Never throws: returns true if file exists and is readable as a file. */
export function fileExists(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function readFileTextSafe(filePath: string, encoding: BufferEncoding = 'utf8'): string | undefined {
  try {
    if (!fs.existsSync(filePath)) return undefined;
    return fs.readFileSync(filePath, { encoding });
  } catch {
    return undefined;
  }
}

export function readJsonSafe<T = unknown>(filePath: string): T | undefined {
  const raw = readFileTextSafe(filePath, 'utf8');
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function normalizeToPosix(p: string): string {
  return p.split(path.sep).join('/');
}

/**
 * Stable codepoint ordering for deterministic comparisons.
 *
 * Uses plain `<` / `>` on UTF-16 code units rather than localeCompare, so
 * fingerprints, persisted state, file inventories and other
 * reproducibility-sensitive operations produce identical results across
 * environments regardless of the system locale.
 */
export function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Sort an array of strings in stable codepoint order.
 */
export function sortStrings(values: string[]): string[] {
  return [...values].sort(compareStrings);
}

