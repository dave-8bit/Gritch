import fs from 'fs';
import path from 'path';

import type { InventoryResult } from './types';
import { normalizeToPosix, readJsonSafe } from './fs';

export interface ModuleRelationship {
  from: string;
  to: string;
  kind: 'import' | 'require';
}

export interface ApplicationAnalysis {
  purpose?: string;
  purposeEvidence: string[];
  entryPoints: string[];
  relationships: ModuleRelationship[];
  evidence: string[];
}

const ENTRY_NAMES = new Set([
  'index.ts', 'index.tsx', 'index.js', 'index.jsx', 'index.mjs',
  'main.ts', 'main.tsx', 'main.js', 'main.jsx', 'main.mjs',
  'app.ts', 'app.tsx', 'app.js', 'app.jsx',
  'server.ts', 'server.js', 'server.mjs', 'cli.ts', 'cli.js',
]);

function resolveRelativeModule(fromFile: string, specifier: string, files: Set<string>): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  const candidates = [
    base,
    `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, `${base}.mjs`,
    `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`, `${base}/index.jsx`,
  ];
  return candidates.find((candidate) => files.has(candidate));
}

export function analyzeApplication(rootPath: string, inventory: InventoryResult): ApplicationAnalysis {
  const files = new Set(
    inventory.files.map((file) => normalizeToPosix(file.relativePath ?? file.path)),
  );
  const evidence: string[] = [];
  const entryPoints = new Set<string>();

  const packageJson = readJsonSafe<{
    description?: unknown;
    main?: unknown;
    module?: unknown;
    bin?: unknown;
  }>(path.join(rootPath, 'package.json'));

  if (typeof packageJson?.description === 'string' && packageJson.description.trim()) {
    evidence.push(`package.json description: ${packageJson.description.trim()}`);
  }

  for (const field of ['main', 'module'] as const) {
    const value = packageJson?.[field];
    if (typeof value === 'string' && value.trim()) {
      const entry = normalizeToPosix(value.trim().replace(/^\.\//, ''));
      if (files.has(entry) || fs.existsSync(path.join(rootPath, entry))) {
        entryPoints.add(entry);
        evidence.push(`package.json ${field}: ${entry}`);
      }
    }
  }

  if (typeof packageJson?.bin === 'string') {
    const entry = normalizeToPosix(packageJson.bin.replace(/^\.\//, ''));
    entryPoints.add(entry);
    evidence.push(`package.json bin: ${entry}`);
  } else if (packageJson?.bin && typeof packageJson.bin === 'object') {
    for (const [name, value] of Object.entries(packageJson.bin as Record<string, unknown>)) {
      if (typeof value === 'string') {
        const entry = normalizeToPosix(value.replace(/^\.\//, ''));
        entryPoints.add(entry);
        evidence.push(`package.json bin ${name}: ${entry}`);
      }
    }
  }

  for (const file of files) {
    const name = path.posix.basename(file);
    if (ENTRY_NAMES.has(name)) {
      entryPoints.add(file);
      evidence.push(`entry-point convention: ${file}`);
    }
  }

  const relationships: ModuleRelationship[] = [];
  const sourceFiles = [...files]
    .filter((file) => /\.(?:[cm]?ts|[cm]?tsx|[cm]?js|[cm]?jsx)$/.test(file))
    .slice(0, 80);

  for (const file of sourceFiles) {
    const fullPath = path.join(rootPath, file.split('/').join(path.sep));
    let contents: string;
    try {
      contents = fs.readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }

    const importPattern = /(?:import\s+(?:[^'";]+\s+from\s*)?|export\s+[^'";]+\s+from\s*)['"]([^'"]+)['"]/g;
    let match: RegExpExecArray | null;
    while ((match = importPattern.exec(contents)) !== null) {
      const target = resolveRelativeModule(file, match[1], files);
      if (target) relationships.push({ from: file, to: target, kind: 'import' });
    }

    const requirePattern = /require\(['"]([^'"]+)['"]\)/g;
    while ((match = requirePattern.exec(contents)) !== null) {
      const target = resolveRelativeModule(file, match[1], files);
      if (target) relationships.push({ from: file, to: target, kind: 'require' });
    }
  }

  const uniqueRelationships = relationships
    .filter((relationship, index, all) =>
      all.findIndex((item) =>
        item.from === relationship.from &&
        item.to === relationship.to &&
        item.kind === relationship.kind,
      ) === index,
    )
    .slice(0, 100);

  const purpose = typeof packageJson?.description === 'string'
    ? packageJson.description.trim() || undefined
    : undefined;

  return {
    purpose,
    purposeEvidence: purpose ? [`package.json description: ${purpose}`] : [],
    entryPoints: [...entryPoints].sort(),
    relationships: uniqueRelationships,
    evidence,
  };
}
