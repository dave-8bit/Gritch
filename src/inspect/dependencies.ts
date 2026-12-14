import { createHash } from 'node:crypto';
import fs from 'fs';
import path from 'path';

import { normalizeToPosix } from './fs';
import { defaultIgnoreRules } from './ignore';

export interface DependencyPackage {
  /** Repository-root-relative POSIX path; "." is the root package. */
  path: string;
  name?: string;
  dependencies: Readonly<Record<string, string>>;
  devDependencies: Readonly<Record<string, string>>;
}

export interface DependencyIndex {
  /** Aggregated package dependencies; conflicts use root-first, then path order. */
  dependencies: Readonly<Record<string, string>>;
  /** Aggregated package devDependencies; conflicts use root-first, then path order. */
  devDependencies: Readonly<Record<string, string>>;
  /** Combined set of dependency + devDependency names. */
  all: ReadonlySet<string>;
  /** Root package.json "packageManager" field, if present. */
  packageManager?: string;
  /** Root package.json "scripts", if present. Raw data only — no detection logic. */
  scripts?: Readonly<Record<string, string>>;
  /** Root and explicitly declared workspace package dependencies, in stable path order. */
  packages: readonly DependencyPackage[];
}

export interface DependencyLoadResult {
  index: DependencyIndex;
  inputFingerprint: string;
}

export interface PreparedDependencyInputs {
  inputFingerprint: string;
  load(): DependencyLoadResult;
}

interface PackageManifest {
  name?: unknown;
  dependencies?: unknown;
  devDependencies?: unknown;
  scripts?: unknown;
  packageManager?: unknown;
  workspaces?: unknown;
  packages?: unknown;
  projects?: unknown;
  projectFolderName?: unknown;
}

interface WorkspacePattern {
  segments: string[];
  excluded: boolean;
}

interface WorkspaceDeclarations {
  /** Each source is evaluated independently; the resulting package sets are unioned. */
  groups: WorkspacePattern[][];
  requiredRushPaths: string[];
}

const cache = new Map<string, DependencyLoadResult>();

type ManifestInputs = Map<string, string | null>;

function asRecord(value: unknown): Record<string, string> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, string>;
  }
  return undefined;
}

function asManifest(value: unknown): PackageManifest | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as PackageManifest;
}

function ownProperty(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error) {
    return String((error as NodeJS.ErrnoException).code);
  }
  return undefined;
}

function isMissingPathError(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function filesystemError(operation: string, filePath: string, error: unknown): Error {
  const code = errorCode(error);
  const codeText = code ? ` (${code})` : '';
  return new Error(`Could not ${operation} workspace path ${filePath}${codeText}: ${errorText(error)}`);
}

function canonicalRepositoryRoot(rootPath: string): string {
  try {
    return fs.realpathSync(rootPath);
  } catch (error) {
    throw filesystemError('resolve repository root', rootPath, error);
  }
}

function isWithinRoot(rootPath: string, targetPath: string): boolean {
  const relativePath = path.relative(rootPath, targetPath);
  return relativePath === '' ||
    (relativePath !== '..' &&
      !relativePath.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relativePath));
}

function declarationError(source: string, detail: string): never {
  throw new Error(`Invalid workspace declaration in ${source}: ${detail}`);
}

function readWorkspaceFile(
  rootPath: string,
  canonicalRoot: string,
  relativePath: string,
  inputs: ManifestInputs,
): string | undefined {
  const filePath = path.join(rootPath, relativePath);
  let linkStat: fs.Stats;
  try {
    linkStat = fs.lstatSync(filePath);
  } catch (error) {
    if (isMissingPathError(error)) {
      inputs.set(relativePath, null);
      return undefined;
    }
    throw filesystemError('inspect manifest', filePath, error);
  }

  if (!linkStat.isFile() && !linkStat.isSymbolicLink()) {
    throw new Error(`Could not read workspace manifest ${filePath}: expected a file`);
  }

  let resolvedPath: string;
  try {
    resolvedPath = fs.realpathSync(filePath);
  } catch (error) {
    if (linkStat.isSymbolicLink() && isMissingPathError(error)) {
      throw new Error(`Could not read workspace manifest ${filePath}: broken symbolic link`);
    }
    if (isMissingPathError(error)) {
      inputs.set(relativePath, null);
      return undefined;
    }
    throw filesystemError('resolve manifest', filePath, error);
  }

  if (!isWithinRoot(canonicalRoot, resolvedPath)) {
    throw new Error(`Workspace manifest resolves outside the repository root: ${filePath}`);
  }

  let targetStat: fs.Stats;
  try {
    targetStat = fs.statSync(resolvedPath);
  } catch (error) {
    if (isMissingPathError(error)) {
      if (linkStat.isSymbolicLink()) {
        throw new Error(`Could not read workspace manifest ${filePath}: broken symbolic link`);
      }
      inputs.set(relativePath, null);
      return undefined;
    }
    throw filesystemError('inspect manifest target', resolvedPath, error);
  }

  if (!targetStat.isFile()) {
    throw new Error(`Could not read workspace manifest ${filePath}: expected a file`);
  }

  try {
    const contents = fs.readFileSync(resolvedPath, 'utf8');
    inputs.set(relativePath, contents);
    return contents;
  } catch (error) {
    if (isMissingPathError(error) && !linkStat.isSymbolicLink()) {
      inputs.set(relativePath, null);
      return undefined;
    }
    throw filesystemError('read manifest', resolvedPath, error);
  }
}

function readJsonManifest(
  rootPath: string,
  canonicalRoot: string,
  relativePath: string,
  inputs: ManifestInputs,
): PackageManifest | undefined {
  const contents = readWorkspaceFile(rootPath, canonicalRoot, relativePath, inputs);
  if (contents === undefined) return undefined;

  return parseJsonManifest(contents, relativePath);
}

function parseJsonManifest(contents: string, relativePath: string): PackageManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents) as unknown;
  } catch (error) {
    return declarationError(relativePath, `malformed JSON (${errorText(error)})`);
  }

  const manifest = asManifest(parsed);
  if (!manifest) return declarationError(relativePath, 'expected a JSON object');
  return manifest;
}

function normalizePattern(
  value: string,
  source: string,
  allowGlobs = true,
  allowExclusion = true,
): WorkspacePattern {
  const trimmed = value.trim();
  const excluded = trimmed.startsWith('!');
  if (excluded && !allowExclusion) {
    return declarationError(source, `exclusions are not valid for this project path: ${value}`);
  }

  const pattern = (excluded ? trimmed.slice(1) : trimmed)
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+$/, '');

  if (!pattern || pattern.startsWith('/') || /^[A-Za-z]:/.test(pattern)) {
    return declarationError(source, `invalid relative workspace path: ${value}`);
  }

  const segments = pattern.split('/').filter((segment) => segment !== '.');
  if (segments.some((segment) => segment === '..' || segment === '')) {
    return declarationError(source, `workspace path escapes the repository or has an empty segment: ${value}`);
  }

  if (/[{}[\]]/.test(pattern) || /[*+?@!]\(/.test(pattern)) {
    return declarationError(source, `unsupported glob syntax in workspace pattern: ${value}`);
  }

  if (!allowGlobs && segments.some((segment) => segment.includes('*') || segment.includes('?'))) {
    return declarationError(source, `Rush projectFolderName must be an exact relative path: ${value}`);
  }

  return { segments, excluded };
}

function patternGroup(
  values: unknown,
  source: string,
  allowGlobs = true,
): WorkspacePattern[] {
  if (!Array.isArray(values)) {
    return declarationError(source, 'expected an array of workspace paths');
  }

  return values.map((value) => {
    if (typeof value !== 'string') {
      return declarationError(source, 'workspace paths must be strings');
    }
    return normalizePattern(value, source, allowGlobs);
  });
}

function parsePnpmScalar(value: string, source: string): string {
  const scalar = value.trim();
  if (scalar.startsWith('"')) {
    const match = scalar.match(/^"((?:[^"\\]|\\.)*)"(?:\s+#.*)?$/);
    if (!match) return declarationError(source, `malformed quoted pnpm workspace pattern: ${value}`);
    try {
      return JSON.parse(`"${match[1]}"`) as string;
    } catch (error) {
      return declarationError(source, `malformed quoted pnpm workspace pattern: ${errorText(error)}`);
    }
  }

  if (scalar.startsWith("'")) {
    const match = scalar.match(/^'((?:[^']|'')*)'(?:\s+#.*)?$/);
    if (!match) return declarationError(source, `malformed quoted pnpm workspace pattern: ${value}`);
    return match[1].replace(/''/g, "'");
  }

  const commentIndex = scalar.search(/\s+#/);
  const plain = (commentIndex >= 0 ? scalar.slice(0, commentIndex) : scalar).trim();
  if (!plain || /\s/.test(plain) || /["']/.test(plain)) {
    return declarationError(source, `unsupported pnpm workspace scalar: ${value}`);
  }
  if (/^[&*!]/.test(plain) || /^(?:null|~|true|false|[-+]?\d+(?:\.\d+)?)$/i.test(plain)) {
    return declarationError(source, `quote YAML indicators and non-string scalars: ${value}`);
  }
  return plain;
}

/**
 * Supports only a top-level `packages:` block sequence of string patterns:
 * plain non-typed scalars or single-/double-quoted scalars, with YAML comments.
 * Quote YAML indicators and non-string scalars. Inline collections, anchors,
 * aliases, and mapping items are rejected rather than partially interpreted.
 */
function pnpmWorkspaceGroup(
  rootPath: string,
  canonicalRoot: string,
  inputs: ManifestInputs,
): WorkspacePattern[] | undefined {
  const source = 'pnpm-workspace.yaml';
  const contents = readWorkspaceFile(rootPath, canonicalRoot, source, inputs);
  if (contents === undefined) return undefined;

  const lines = contents.split(/\r?\n/);
  let packagesLine = -1;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.length !== line.trimStart().length) continue;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^packages\s*:/.test(trimmed)) {
      if (packagesLine >= 0) return declarationError(source, 'duplicate top-level packages key');
      packagesLine = index;
    }
  }

  if (packagesLine < 0) {
    return declarationError(source, 'expected a top-level packages: block list');
  }

  const keyLine = lines[packagesLine].trim();
  const suffix = keyLine.replace(/^packages\s*:/, '').trim();
  if (suffix && !suffix.startsWith('#')) {
    return declarationError(source, 'inline packages syntax is unsupported; use a block list');
  }

  const values: string[] = [];
  let sequenceIndent: number | undefined;
  for (let index = packagesLine + 1; index < lines.length; index++) {
    const line = lines[index];
    const leading = line.match(/^[ \t]*/)?.[0] ?? '';
    if (leading.includes('\t')) {
      return declarationError(source, `tab indentation is unsupported on line ${index + 1}`);
    }

    const content = line.slice(leading.length);
    if (!content.trim() || content.trimStart().startsWith('#')) continue;
    if (leading.length === 0) break;

    if (sequenceIndent === undefined) sequenceIndent = leading.length;
    else if (leading.length !== sequenceIndent) {
      return declarationError(source, `inconsistent packages indentation on line ${index + 1}`);
    }

    const item = content.match(/^-\s+(.+)$/);
    if (!item) return declarationError(source, `unsupported packages block entry: ${content.trim()}`);
    values.push(parsePnpmScalar(item[1], source));
  }

  if (values.length === 0) {
    return declarationError(source, 'packages: block list must contain at least one pattern');
  }

  return patternGroup(values, source);
}

function declaredWorkspacePatterns(
  rootPath: string,
  canonicalRoot: string,
  rootManifest: PackageManifest | undefined,
  inputs: ManifestInputs,
): WorkspaceDeclarations {
  const groups: WorkspacePattern[][] = [];
  const requiredRushPaths: string[] = [];
  const workspaces = rootManifest?.workspaces;

  if (workspaces !== undefined) {
    let values: unknown;
    if (Array.isArray(workspaces)) {
      values = workspaces;
    } else if (workspaces && typeof workspaces === 'object') {
      if (!ownProperty(workspaces, 'packages')) {
        return declarationError('package.json', 'workspaces object must contain a packages array');
      }
      values = (workspaces as { packages?: unknown }).packages;
    } else {
      return declarationError('package.json', 'workspaces must be an array or an object with a packages array');
    }
    groups.push(patternGroup(values, 'package.json'));
  }

  const pnpmGroup = pnpmWorkspaceGroup(rootPath, canonicalRoot, inputs);
  if (pnpmGroup) groups.push(pnpmGroup);

  const lerna = readJsonManifest(rootPath, canonicalRoot, 'lerna.json', inputs);
  if (lerna && lerna.packages !== undefined) {
    groups.push(patternGroup(lerna.packages, 'lerna.json'));
  }

  const rush = readJsonManifest(rootPath, canonicalRoot, 'rush.json', inputs);
  if (rush) {
    if (!Array.isArray(rush.projects)) {
      return declarationError('rush.json', 'expected a projects array');
    }

    const rushPatterns = rush.projects.map((project) => {
      const projectManifest = asManifest(project);
      if (!projectManifest || typeof projectManifest.projectFolderName !== 'string') {
        return declarationError('rush.json', 'each project must have a string projectFolderName');
      }

      const normalized = normalizePattern(
        projectManifest.projectFolderName,
        'rush.json',
        false,
        false,
      );
      requiredRushPaths.push(normalized.segments.join('/'));
      return normalized;
    });
    groups.push(rushPatterns);
  }

  return { groups, requiredRushPaths };
}

function segmentMatches(pattern: string, segment: string): boolean {
  let expression = '^';
  for (const character of pattern) {
    if (character === '*') expression += '.*';
    else if (character === '?') expression += '.';
    else expression += '\\.^$+?()|[]{}'.includes(character) ? `\\${character}` : character;
  }
  expression += '$';
  return new RegExp(expression).test(segment);
}

function matchesSegments(pattern: string[], segments: string[], patternIndex = 0, segmentIndex = 0): boolean {
  if (patternIndex === pattern.length) return segmentIndex === segments.length;

  if (pattern[patternIndex] === '**') {
    return matchesSegments(pattern, segments, patternIndex + 1, segmentIndex) ||
      (segmentIndex < segments.length && matchesSegments(pattern, segments, patternIndex, segmentIndex + 1));
  }

  return segmentIndex < segments.length &&
    segmentMatches(pattern[patternIndex], segments[segmentIndex]) &&
    matchesSegments(pattern, segments, patternIndex + 1, segmentIndex + 1);
}

function isIncludedByPatterns(relativePath: string, patterns: WorkspacePattern[]): boolean {
  const segments = relativePath ? relativePath.split('/') : [];
  let included = false;
  // Patterns are ordered within a declaration; the last matching pattern wins.
  for (const pattern of patterns) {
    if (matchesSegments(pattern.segments, segments)) included = !pattern.excluded;
  }
  return included;
}

function childDirectories(
  directory: string,
  shouldInclude: (name: string) => boolean,
): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    throw filesystemError('list directory', directory, error);
  }

  const children: string[] = [];
  for (const entry of entries) {
    if (defaultIgnoreRules.dirNames.has(entry.name) || !shouldInclude(entry.name)) continue;
    if (entry.isDirectory()) {
      children.push(entry.name);
    } else if (entry.isSymbolicLink()) {
      isDirectory(path.join(directory, entry.name));
    }
  }
  return children.sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

function isDirectory(directory: string): boolean {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(directory);
  } catch (error) {
    if (isMissingPathError(error)) return false;
    throw filesystemError('inspect directory', directory, error);
  }

  if (stat.isSymbolicLink()) {
    let target: fs.Stats;
    try {
      target = fs.statSync(directory);
    } catch (error) {
      if (isMissingPathError(error)) {
        throw new Error(`Could not inspect workspace symlink ${directory}: target is missing`);
      }
      throw filesystemError('inspect symlink target', directory, error);
    }
    if (target.isDirectory()) {
      throw new Error(`Workspace directory symlinks are not supported: ${directory}`);
    }
    return false;
  }

  return stat.isDirectory();
}

function expandPattern(rootPath: string, segments: string[]): string[] {
  const matches = new Set<string>();

  const visit = (directory: string, index: number): void => {
    if (index === segments.length) {
      const relativePath = normalizeToPosix(path.relative(rootPath, directory)) || '.';
      matches.add(relativePath);
      return;
    }

    const segment = segments[index];
    if (segment === '**') {
      visit(directory, index + 1);
      for (const child of childDirectories(directory, () => true)) {
        visit(path.join(directory, child), index);
      }
      return;
    }

    if (segment.includes('*') || segment.includes('?')) {
      for (const child of childDirectories(directory, (name) => segmentMatches(segment, name))) {
        visit(path.join(directory, child), index + 1);
      }
      return;
    }

    const child = path.join(directory, segment);
    if (isDirectory(child)) visit(child, index + 1);
  };

  visit(rootPath, 0);
  return Array.from(matches);
}

interface WorkspacePackageManifest {
  path: string;
  contents: string;
}

function discoverWorkspacePackageManifests(
  rootPath: string,
  canonicalRoot: string,
  declarations: WorkspaceDeclarations,
  inputs: ManifestInputs,
): WorkspacePackageManifest[] {
  const packages: WorkspacePackageManifest[] = [];
  for (const group of declarations.groups) {
    const candidates = new Set<string>();
    for (const pattern of group) {
      if (!pattern.excluded) {
        for (const match of expandPattern(rootPath, pattern.segments)) candidates.add(match);
      }
    }

    const includedCandidates = Array.from(candidates)
      .filter((candidate) => candidate !== '.' && isIncludedByPatterns(candidate, group))
      .sort((left, right) => left < right ? -1 : left > right ? 1 : 0);

    for (const relativePath of includedCandidates) {
      if (packages.some((pkg) => pkg.path === relativePath)) continue;

      const manifestPath = `${relativePath}/package.json`;
      const contents = readWorkspaceFile(rootPath, canonicalRoot, manifestPath, inputs);
      if (contents === undefined) {
        const hasNestedCandidate = includedCandidates.some((candidate) =>
          candidate.startsWith(`${relativePath}/`));
        if (hasNestedCandidate) continue;
        return declarationError(manifestPath, 'workspace directory has no package.json');
      }

      packages.push({
        path: relativePath,
        contents,
      });
    }
  }

  packages.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  for (const requiredPath of declarations.requiredRushPaths) {
    if (!packages.some((pkg) => pkg.path === requiredPath)) {
      return declarationError('rush.json', `project path "${requiredPath}" is missing or has no package.json`);
    }
  }

  return packages;
}

function mergeDependencies(
  packages: DependencyPackage[],
  field: 'dependencies' | 'devDependencies',
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const pkg of packages) {
    for (const [name, version] of Object.entries(pkg[field])) {
      if (!Object.prototype.hasOwnProperty.call(merged, name)) merged[name] = version;
    }
  }
  return merged;
}

/**
 * Loads root and explicitly declared workspace package dependencies.
 * Invalid declarations and matched workspace directories without package.json throw descriptive errors.
 * Parsed indexes are reused only while their discovered manifest fingerprint is unchanged.
 */
function fingerprintManifestInputs(inputs: ManifestInputs): string {
  const contents = Array.from(inputs.entries())
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return createHash('sha256')
    .update(JSON.stringify(contents))
    .digest('hex');
}

/**
 * Loads dependency data and fingerprints the exact manifest inputs used to create it.
 * The fingerprint includes absent optional declaration files and is stable by path.
 */
export function loadDependencyInputs(rootPath: string): DependencyLoadResult {
  const resolvedRoot = path.resolve(rootPath);
  const prepared = prepareDependencyInputs(resolvedRoot);
  const cached = cache.get(resolvedRoot);
  if (cached && cached.inputFingerprint === prepared.inputFingerprint) return cached;
  return prepared.load();
}

/**
 * Discovers and reads the exact manifests used by indexing. Workspace package
 * JSON is parsed lazily so persisted-cache validation does not build an index.
 */
export function prepareDependencyInputs(rootPath: string): PreparedDependencyInputs {
  const resolvedRoot = path.resolve(rootPath);
  const canonicalRoot = canonicalRepositoryRoot(resolvedRoot);
  const inputs: ManifestInputs = new Map();
  const rootManifest = readJsonManifest(resolvedRoot, canonicalRoot, 'package.json', inputs);
  const declarations = declaredWorkspacePatterns(resolvedRoot, canonicalRoot, rootManifest, inputs);
  const workspaceManifests = discoverWorkspacePackageManifests(
    resolvedRoot,
    canonicalRoot,
    declarations,
    inputs,
  );
  const inputFingerprint = fingerprintManifestInputs(inputs);
  let result: DependencyLoadResult | undefined;

  return {
    inputFingerprint,
    load(): DependencyLoadResult {
      if (result) return result;

      const packages: DependencyPackage[] = [];
      if (rootManifest) {
        packages.push({
          path: '.',
          name: typeof rootManifest.name === 'string' ? rootManifest.name : undefined,
          dependencies: asRecord(rootManifest.dependencies) ?? {},
          devDependencies: asRecord(rootManifest.devDependencies) ?? {},
        });
      }

      packages.push(...workspaceManifests.map(({ path: packagePath, contents }) => {
        const manifest = parseJsonManifest(contents, `${packagePath}/package.json`);
        return {
          path: packagePath,
          name: typeof manifest.name === 'string' ? manifest.name : undefined,
          dependencies: asRecord(manifest.dependencies) ?? {},
          devDependencies: asRecord(manifest.devDependencies) ?? {},
        };
      }));

      const dependencies = mergeDependencies(packages, 'dependencies');
      const devDependencies = mergeDependencies(packages, 'devDependencies');
      result = {
        index: {
          dependencies,
          devDependencies,
          all: new Set<string>([...Object.keys(dependencies), ...Object.keys(devDependencies)]),
          packageManager: typeof rootManifest?.packageManager === 'string'
            ? rootManifest.packageManager
            : undefined,
          scripts: asRecord(rootManifest?.scripts),
          packages,
        },
        inputFingerprint,
      };
      cache.set(resolvedRoot, result);
      return result;
    },
  };
}

export function loadDependencies(rootPath: string): DependencyIndex {
  return loadDependencyInputs(rootPath).index;
}

export function hasDependency(index: DependencyIndex, name: string): boolean {
  return index.all.has(name);
}

export function hasAnyDependency(index: DependencyIndex, names: string[]): boolean {
  return names.some((n) => hasDependency(index, n));
}

export function getDependencies(index: DependencyIndex): readonly string[] {
  return Array.from(index.all);
}

/** Clears parsed indexes so the next load rebuilds them from current manifest contents. */
export function clearDependencyCache(): void {
  cache.clear();
}
