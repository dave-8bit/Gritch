import fs from 'fs';
import path from 'path';
import { shouldIgnorePath, defaultIgnoreRules, type IgnoreRules } from './ignore';

export interface WalkOptions {
  root: string;
  /** Maximum depth relative to root (0 = only root itself) */
  maxDepth?: number;
  /** Maximum number of files to yield */
  maxFiles?: number;
  /** Follow internal symlinks safely? Default: false */
  followSymlinks?: boolean;
  /** Ignore rules */
  ignore?: IgnoreRules;
}

export interface WalkEntry {
  fullPath: string;
  relativePath: string;
  stat: fs.Stats;
}

/**
 * Safe recursive walk that avoids common directories.
 * Yields both files and stats; does not read file contents.
 *
 * Symlink policy:
 * - By default symlinks are not followed, so external files are never exposed.
 * - When followSymlinks is true, only internal symlinks whose resolved target
 *   stays within the canonical repository root are followed.
 * - Directory symlink cycles are detected and skipped.
 * - Each canonical real path is yielded at most once, avoiding duplicate
 *   inventory entries through multiple symlinks.
 */
export function* walkFiles(options: WalkOptions): Generator<WalkEntry, void, void> {
  const {
    root,
    maxDepth = 20,
    maxFiles = 10_000,
    followSymlinks = false,
    ignore = defaultIgnoreRules,
  } = options;

  const rootAbs = path.resolve(root);
  let count = 0;
  const seenDirs = new Set<string>();
  const seenFiles = new Set<string>();

  function* walkDir(dir: string, depth: number): Generator<WalkEntry> {
    if (count >= maxFiles) return;
    if (depth > maxDepth) return;

    const realDir = fs.realpathSync.native(dir);
    if (seenDirs.has(realDir)) return;
    seenDirs.add(realDir);

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (count >= maxFiles) return;

      const full = path.join(dir, entry.name);
      const rel = path.relative(rootAbs, full);

      // Ignore by path segments
      if (shouldIgnorePath(rel, ignore)) continue;

      if (entry.isDirectory()) {
        if (!followSymlinks && entry.isSymbolicLink && entry.isSymbolicLink()) {
          continue;
        }

        if (followSymlinks && entry.isSymbolicLink && entry.isSymbolicLink()) {
          let real: string;
          try {
            real = fs.realpathSync(full);
          } catch {
            // Broken symlink: skip rather than expose outside content.
            continue;
          }
          const realRel = path.relative(rootAbs, real);
          if (
            realRel === '..' ||
            realRel.startsWith(`..${path.sep}`) ||
            path.isAbsolute(realRel)
          ) {
            // External symlink: do not escape the repository root.
            continue;
          }
        }

        yield* walkDir(full, depth + 1);
        continue;
      }

      if (entry.isSymbolicLink() && entry.isSymbolicLink()) {
        if (!followSymlinks) continue;

        let real: string;
        try {
          real = fs.realpathSync(full);
        } catch {
          // Broken symlink: skip.
          continue;
        }
        const realRel = path.relative(rootAbs, real);
        if (
          realRel === '..' ||
          realRel.startsWith(`..${path.sep}`) ||
          path.isAbsolute(realRel)
        ) {
          // External symlink: do not escape the repository root.
          continue;
        }
        if (seenFiles.has(real)) continue;
        seenFiles.add(real);

        let stat: fs.Stats;
        try {
          stat = fs.statSync(real);
        } catch {
          continue;
        }
        if (!stat.isFile()) continue;

        count++;
        yield { fullPath: full, relativePath: rel, stat };
        continue;
      }

      if (entry.isFile()) {
        let stat: fs.Stats;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }

        const realFull = fs.realpathSync.native(full);
        if (seenFiles.has(realFull)) continue;
        seenFiles.add(realFull);

        count++;
        yield { fullPath: full, relativePath: rel, stat };
      }
    }
  }

  yield* walkDir(rootAbs, 0);
}
