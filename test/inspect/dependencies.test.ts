import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

import {
  loadDependencies,
  hasDependency,
  hasAnyDependency,
  getDependencies,
  clearDependencyCache,
} from '../../src/inspect/dependencies';

function makeRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gritch-deps-'));
}

function writePkg(root: string, content: string) {
  fs.writeFileSync(path.join(root, 'package.json'), content, 'utf8');
}

function writeWorkspacePkg(root: string, rel: string, content: string) {
  const manifestPath = path.join(root, rel, 'package.json');
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, content, 'utf8');
}

function symlinkOrSkip(
  context: { skip: (message?: string) => never },
  target: string,
  linkPath: string,
  type: 'file' | 'dir' | 'junction',
): void {
  try {
    fs.symlinkSync(target, linkPath, type);
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error
      ? String((error as NodeJS.ErrnoException).code)
      : undefined;
    const unsupported = ['ENOTSUP', 'EOPNOTSUPP'].includes(code ?? '') ||
      (process.platform === 'win32' && ['EPERM', 'EACCES', 'UNKNOWN'].includes(code ?? ''));
    if (unsupported) context.skip(`Symlinks are unavailable on this platform: ${code}`);
    throw error;
  }
}

describe('inspect/dependencies', () => {
  beforeEach(() => {
    clearDependencyCache();
  });

  it('loads dependencies correctly', () => {
    const root = makeRoot();
    writePkg(
      root,
      JSON.stringify({
        name: 'x',
        version: '0.0.0',
        dependencies: { react: '^18.0.0' },
        devDependencies: { vite: '^5.0.0' },
        scripts: { dev: 'vite' },
        packageManager: 'pnpm@9.0.0',
      }),
    );

    const index = loadDependencies(root);
    expect(index.dependencies).toEqual({ react: '^18.0.0' });
    expect(index.devDependencies).toEqual({ vite: '^5.0.0' });
    expect(Array.from(index.all).sort()).toEqual(['react', 'vite']);
    expect(index.packageManager).toBe('pnpm@9.0.0');
    expect(index.scripts).toEqual({ dev: 'vite' });
    expect(index.packages).toEqual([{
      path: '.',
      name: 'x',
      dependencies: { react: '^18.0.0' },
      devDependencies: { vite: '^5.0.0' },
    }]);
  });

  it('handles missing package.json', () => {
    const root = makeRoot();

    const index = loadDependencies(root);
    expect(index.dependencies).toEqual({});
    expect(index.devDependencies).toEqual({});
    expect(index.all.size).toBe(0);
    expect(index.packageManager).toBeUndefined();
    expect(index.scripts).toBeUndefined();
    expect(index.packages).toEqual([]);
  });

  it('treats a missing optional workspace directory as no matches', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({
      workspaces: ['packages/*'],
      dependencies: { rootOnly: '^1.0.0' },
    }));

    const index = loadDependencies(root);

    expect(index.dependencies).toEqual({ rootOnly: '^1.0.0' });
    expect(index.packages.map((pkg) => pkg.path)).toEqual(['.']);
  });

  it('surfaces workspace traversal and manifest read failures', () => {
    const traversalRoot = makeRoot();
    writePkg(traversalRoot, JSON.stringify({ workspaces: ['packages/*'] }));
    fs.mkdirSync(path.join(traversalRoot, 'packages'));
    const readdirSpy = vi.spyOn(fs, 'readdirSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    });

    try {
      expect(() => loadDependencies(traversalRoot)).toThrow(/Could not list directory.*EACCES/);
    } finally {
      readdirSpy.mockRestore();
    }

    const disappearedRoot = makeRoot();
    writePkg(disappearedRoot, JSON.stringify({ workspaces: ['packages/*'] }));
    fs.mkdirSync(path.join(disappearedRoot, 'packages'));
    const missingSpy = vi.spyOn(fs, 'readdirSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('directory disappeared'), { code: 'ENOENT' });
    });

    try {
      expect(() => loadDependencies(disappearedRoot)).toThrow(/Could not list directory.*ENOENT/);
    } finally {
      missingSpy.mockRestore();
    }

    const readRoot = makeRoot();
    writePkg(readRoot, JSON.stringify({ dependencies: { expected: '^1.0.0' } }));
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('I/O failure'), { code: 'EIO' });
    });

    try {
      expect(() => loadDependencies(readRoot)).toThrow(/Could not read manifest.*package\.json.*EIO/);
    } finally {
      readSpy.mockRestore();
    }
  });

  it('handles invalid JSON', () => {
    const root = makeRoot();
    writePkg(root, '{ this is not json ');

    expect(() => loadDependencies(root)).toThrow(/Invalid workspace declaration in package\.json: malformed JSON/);
  });

  it('handles malformed dependency fields', () => {
    const root = makeRoot();
    writePkg(
      root,
      JSON.stringify({
        name: 'x',
        dependencies: 'not-an-object',
        devDependencies: ['also', 'wrong'],
        packageManager: 42,
      }),
    );

    const index = loadDependencies(root);
    expect(index.dependencies).toEqual({});
    expect(index.devDependencies).toEqual({});
    expect(index.packageManager).toBeUndefined();
  });

  it('dependency lookup works', () => {
    const root = makeRoot();
    writePkg(
      root,
      JSON.stringify({
        dependencies: { express: '^4.0.0' },
        devDependencies: { typescript: '^5.0.0' },
      }),
    );

    const index = loadDependencies(root);
    expect(hasDependency(index, 'express')).toBe(true);
    expect(hasDependency(index, 'typescript')).toBe(true);
    expect(hasDependency(index, 'webpack')).toBe(false);
    expect(hasAnyDependency(index, ['webpack', 'express'])).toBe(true);
    expect(hasAnyDependency(index, ['webpack', 'rollup'])).toBe(false);
    expect(hasAnyDependency(index, [])).toBe(false);
    expect(getDependencies(index).slice().sort()).toEqual(['express', 'typescript']);
  });

  it('revalidates cached indexes against current manifest contents', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ dependencies: { react: '^18.0.0' } }));

    const first = loadDependencies(root);
    expect(hasDependency(first, 'react')).toBe(true);
    expect(loadDependencies(root)).toBe(first);

    // A changed manifest must invalidate the parsed dependency index.
    writePkg(root, JSON.stringify({ dependencies: { vue: '^3.0.0' } }));
    const second = loadDependencies(root);
    expect(second).not.toBe(first);
    expect(hasDependency(second, 'react')).toBe(false);
    expect(hasDependency(second, 'vue')).toBe(true);

    // Clearing still drops the parsed result even when the inputs are unchanged.
    clearDependencyCache();
    const third = loadDependencies(root);
    expect(third).not.toBe(second);
    expect(hasDependency(third, 'vue')).toBe(true);
    expect(hasDependency(third, 'react')).toBe(false);
  });

  it('caches per resolved root (different roots are independent)', () => {
    const rootA = makeRoot();
    const rootB = makeRoot();
    writePkg(rootA, JSON.stringify({ dependencies: { react: '1' } }));
    writePkg(rootB, JSON.stringify({ dependencies: { vue: '1' } }));

    const a = loadDependencies(rootA);
    const b = loadDependencies(rootB);
    expect(a).not.toBe(b);
    expect(hasDependency(a, 'react')).toBe(true);
    expect(hasDependency(b, 'vue')).toBe(true);
  });

  it('loads package.json workspaces in stable package-path order', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({
      name: 'workspace-root',
      workspaces: { packages: ['apps/*', 'packages/*'] },
      dependencies: { rootOnly: '^1.0.0' },
    }));
    writeWorkspacePkg(root, 'packages/shared', JSON.stringify({
      name: '@example/shared',
      devDependencies: { typescript: '^5.0.0' },
    }));
    writeWorkspacePkg(root, 'apps/web', JSON.stringify({
      name: '@example/web',
      dependencies: { react: '^18.0.0' },
    }));

    const index = loadDependencies(root);

    expect(index.all).toEqual(new Set(['rootOnly', 'react', 'typescript']));
    expect(index.packages.map((pkg) => pkg.path)).toEqual(['.', 'apps/web', 'packages/shared']);
    expect(index.packages[1].name).toBe('@example/web');
    expect(index.packages[1].dependencies).toEqual({ react: '^18.0.0' });
    expect(index.packages[2].devDependencies).toEqual({ typescript: '^5.0.0' });
  });

  it('unions packages declared by separate workspace sources and deduplicates overlaps', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({
      workspaces: ['apps/*'],
      dependencies: {},
    }));
    fs.writeFileSync(
      path.join(root, 'lerna.json'),
      JSON.stringify({ packages: ['apps/*', 'packages/*'] }),
      'utf8',
    );
    writeWorkspacePkg(root, 'apps/web', JSON.stringify({ dependencies: { react: '^18.0.0' } }));
    writeWorkspacePkg(root, 'packages/shared', JSON.stringify({ dependencies: { shared: '^1.0.0' } }));

    const index = loadDependencies(root);

    expect(index.packages.map((pkg) => pkg.path)).toEqual(['.', 'apps/web', 'packages/shared']);
    expect(index.dependencies).toEqual({ react: '^18.0.0', shared: '^1.0.0' });
  });

  it('rejects unsupported workspace glob syntax', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ workspaces: ['packages/{app,lib}'] }));

    expect(() => loadDependencies(root)).toThrow(/unsupported glob syntax/);
  });

  it.each([
    '&workspacePaths',
    '*workspacePaths',
    '!include',
    'null',
    '~',
    'true',
    '42',
  ])('rejects YAML indicator or typed pnpm scalar %s', (scalar) => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ name: 'pnpm-root' }));
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), `packages:\n  - ${scalar}\n`, 'utf8');

    expect(() => loadDependencies(root)).toThrow(/pnpm-workspace\.yaml/);
  });

  it.each(['/outside/*', 'C:\\outside\\*'])('rejects absolute workspace pattern %s', (pattern) => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ workspaces: [pattern] }));

    expect(() => loadDependencies(root)).toThrow(/invalid relative workspace path/);
  });

  it('loads pnpm, Lerna, and Rush packages only from their declared locations', () => {
    const pnpmRoot = makeRoot();
    writePkg(pnpmRoot, JSON.stringify({ name: 'pnpm-root' }));
    fs.writeFileSync(path.join(pnpmRoot, 'pnpm-workspace.yaml'), 'packages:\n  - "apps/*"\n', 'utf8');
    writeWorkspacePkg(pnpmRoot, 'apps/web', JSON.stringify({ dependencies: { react: '^18.0.0' } }));
    expect(loadDependencies(pnpmRoot).all.has('react')).toBe(true);

    const lernaRoot = makeRoot();
    writePkg(lernaRoot, JSON.stringify({ name: 'lerna-root' }));
    fs.writeFileSync(path.join(lernaRoot, 'lerna.json'), JSON.stringify({ packages: ['modules/*'] }), 'utf8');
    writeWorkspacePkg(lernaRoot, 'modules/core', JSON.stringify({ dependencies: { coreOnly: '^1.0.0' } }));
    expect(loadDependencies(lernaRoot).all.has('coreOnly')).toBe(true);

    const rushRoot = makeRoot();
    writePkg(rushRoot, JSON.stringify({ name: 'rush-root' }));
    fs.writeFileSync(
      path.join(rushRoot, 'rush.json'),
      JSON.stringify({ projects: [{ projectFolderName: 'apps/api' }] }),
      'utf8',
    );
    writeWorkspacePkg(rushRoot, 'apps/api', JSON.stringify({ dependencies: { apiOnly: '^1.0.0' } }));
    expect(loadDependencies(rushRoot).all.has('apiOnly')).toBe(true);
  });

  it('parses pnpm block lists with comments and quoted patterns', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ name: 'pnpm-root' }));
    fs.writeFileSync(
      path.join(root, 'pnpm-workspace.yaml'),
      [
        '# Workspace package roots',
        'packages: # supported block-list form',
        '  # quoted and plain patterns are accepted',
        "  - 'apps/*' # web apps",
        '  # comments may separate sequence entries',
        '  - "packages/*"',
        '  - tools/*',
      ].join('\n'),
      'utf8',
    );
    writeWorkspacePkg(root, 'apps/web', JSON.stringify({ dependencies: { react: '^18.0.0' } }));
    writeWorkspacePkg(root, 'packages/shared', JSON.stringify({ dependencies: { shared: '^1.0.0' } }));
    writeWorkspacePkg(root, 'tools/cli', JSON.stringify({ dependencies: { commander: '^12.0.0' } }));

    const index = loadDependencies(root);

    expect(index.packages.map((pkg) => pkg.path)).toEqual(['.', 'apps/web', 'packages/shared', 'tools/cli']);
    expect(index.all).toEqual(new Set(['react', 'shared', 'commander']));
  });

  it('accepts a consistent non-default pnpm sequence indentation', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ name: 'pnpm-root' }));
    fs.writeFileSync(
      path.join(root, 'pnpm-workspace.yaml'),
      'packages:\n    - apps/*\n    - packages/*\n',
      'utf8',
    );
    writeWorkspacePkg(root, 'apps/web', JSON.stringify({ dependencies: { react: '^18.0.0' } }));
    writeWorkspacePkg(root, 'packages/shared', JSON.stringify({ dependencies: { shared: '^1.0.0' } }));

    expect(loadDependencies(root).all).toEqual(new Set(['react', 'shared']));
  });

  it.each([
    ['inline syntax', 'packages: ["packages/*"]'],
    ['malformed list item', 'packages:\n  - { include: "packages/*" }'],
    ['malformed quoted pattern', 'packages:\n  - "packages/*'],
    ['unquoted alias', 'packages:\n  - *workspacePaths'],
    ['missing packages block', 'catalogs:\n  default: {}'],
  ])('reports unsupported or malformed pnpm %s', (_caseName, contents) => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ name: 'pnpm-root' }));
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), contents, 'utf8');

    expect(() => loadDependencies(root)).toThrow(/pnpm-workspace\.yaml/);
  });

  it.each([
    ['inconsistent indentation', 'packages:\n  - apps/*\n   - packages/*\n'],
    ['tab indentation', 'packages:\n\t- apps/*\n'],
    ['empty list', 'packages:\n'],
  ])('rejects pnpm %s', (_caseName, contents) => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ name: 'pnpm-root' }));
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), contents, 'utf8');

    expect(() => loadDependencies(root)).toThrow(/pnpm-workspace\.yaml/);
  });

  it('reports an unreadable pnpm workspace manifest', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ name: 'pnpm-root' }));
    fs.mkdirSync(path.join(root, 'pnpm-workspace.yaml'));

    expect(() => loadDependencies(root)).toThrow(/pnpm-workspace\.yaml: expected a file/);
  });

  it('accepts a manifest symlink whose resolved target remains inside the repository', (context) => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ workspaces: ['packages/*'] }));
    const packageDirectory = path.join(root, 'packages', 'app');
    fs.mkdirSync(packageDirectory, { recursive: true });
    const target = path.join(root, 'manifests', 'app.json');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify({ dependencies: { internal: '^1.0.0' } }), 'utf8');
    symlinkOrSkip(context, target, path.join(packageDirectory, 'package.json'), 'file');

    expect(loadDependencies(root).all.has('internal')).toBe(true);
  });

  it('rejects external manifest symlinks before reading their content', (context) => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ workspaces: ['packages/*'] }));
    const packageDirectory = path.join(root, 'packages', 'app');
    fs.mkdirSync(packageDirectory, { recursive: true });
    const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gritch-deps-outside-'));
    const outsideManifest = path.join(outsideRoot, 'package.json');
    fs.writeFileSync(outsideManifest, JSON.stringify({ dependencies: { external: '^1.0.0' } }), 'utf8');
    const packageManifest = path.join(packageDirectory, 'package.json');
    symlinkOrSkip(context, outsideManifest, packageManifest, 'file');
    const readSpy = vi.spyOn(fs, 'readFileSync');

    try {
      expect(() => loadDependencies(root)).toThrow(/resolves outside the repository root/);
      expect(readSpy).not.toHaveBeenCalledWith(outsideManifest, 'utf8');
    } finally {
      readSpy.mockRestore();
      fs.rmSync(outsideRoot, { recursive: true, force: true });
    }
  });

  it('rejects an external root declaration manifest symlink before reading its content', (context) => {
    const root = makeRoot();
    const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gritch-deps-outside-root-'));
    const outsideManifest = path.join(outsideRoot, 'package.json');
    fs.writeFileSync(outsideManifest, JSON.stringify({
      workspaces: ['packages/*'],
      dependencies: { external: '^1.0.0' },
    }), 'utf8');
    fs.rmSync(path.join(root, 'package.json'), { force: true });
    symlinkOrSkip(context, outsideManifest, path.join(root, 'package.json'), 'file');
    const readSpy = vi.spyOn(fs, 'readFileSync');

    try {
      expect(() => loadDependencies(root)).toThrow(/resolves outside the repository root/);
      expect(readSpy).not.toHaveBeenCalledWith(outsideManifest, 'utf8');
    } finally {
      readSpy.mockRestore();
      fs.rmSync(outsideRoot, { recursive: true, force: true });
    }
  });

  it('rejects a matching internal workspace directory symlink', (context) => {
    const root = makeRoot();
    try {
      writePkg(root, JSON.stringify({ workspaces: ['packages/*'] }));
      const targetDirectory = path.join(root, 'packages', 'real');
      fs.mkdirSync(targetDirectory, { recursive: true });
      writeWorkspacePkg(root, 'packages/real', JSON.stringify({
        dependencies: { internal: '^1.0.0' },
      }));
      symlinkOrSkip(
        context,
        targetDirectory,
        path.join(root, 'packages', 'linked'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );

      expect(() => loadDependencies(root)).toThrow(/Workspace directory symlinks are not supported/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a matching symlinked workspace directory without reading outside files', (context) => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ workspaces: ['packages/*'] }));
    const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gritch-deps-outside-dir-'));
    const outsideManifest = path.join(outsideRoot, 'package.json');
    fs.writeFileSync(outsideManifest, JSON.stringify({ dependencies: { external: '^1.0.0' } }), 'utf8');
    fs.mkdirSync(path.join(root, 'packages'), { recursive: true });
    const linkPath = path.join(root, 'packages', 'external');
    symlinkOrSkip(context, outsideRoot, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    const readSpy = vi.spyOn(fs, 'readFileSync');

    try {
      expect(() => loadDependencies(root)).toThrow(/Workspace directory symlinks are not supported/);
      expect(readSpy).not.toHaveBeenCalledWith(outsideManifest, 'utf8');
    } finally {
      readSpy.mockRestore();
      fs.rmSync(outsideRoot, { recursive: true, force: true });
    }
  });

  it('reports a broken manifest symlink target', (context) => {
    const root = makeRoot();
    try {
      symlinkOrSkip(context, path.join(root, 'missing-package.json'), path.join(root, 'package.json'), 'file');
      expect(() => loadDependencies(root)).toThrow(/broken symbolic link/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports symlink resolution failures', (context) => {
    const root = makeRoot();
    const manifestPath = path.join(root, 'package.json');
    try {
      symlinkOrSkip(context, manifestPath, manifestPath, 'file');
      expect(() => loadDependencies(root)).toThrow(/Could not resolve manifest.*ELOOP/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports a missing workspace symlink target', (context) => {
    const root = makeRoot();
    try {
      writePkg(root, JSON.stringify({ workspaces: ['packages/*'] }));
      fs.mkdirSync(path.join(root, 'packages'), { recursive: true });
      symlinkOrSkip(
        context,
        path.join(root, 'missing-directory'),
        path.join(root, 'packages', 'missing'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      expect(() => loadDependencies(root)).toThrow(/workspace symlink.*target is missing/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps duplicates attributed and resolves version conflicts root-first then by path', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({
      name: 'root',
      workspaces: ['packages/*'],
      dependencies: { shared: '^1.0.0' },
    }));
    writeWorkspacePkg(root, 'packages/b', JSON.stringify({
      dependencies: { shared: '^3.0.0', packageOnly: '^1.0.0' },
    }));
    writeWorkspacePkg(root, 'packages/a', JSON.stringify({
      dependencies: { shared: '^2.0.0', packageOnly: '^2.0.0' },
    }));

    const index = loadDependencies(root);

    expect(index.dependencies).toEqual({ shared: '^1.0.0', packageOnly: '^2.0.0' });
    expect(index.packages.map((pkg) => pkg.path)).toEqual(['.', 'packages/a', 'packages/b']);
    expect(index.packages.map((pkg) => pkg.dependencies.shared)).toEqual(['^1.0.0', '^2.0.0', '^3.0.0']);
    expect(index.packages[1].dependencies.packageOnly).toBe('^2.0.0');
    expect(index.packages[2].dependencies.packageOnly).toBe('^1.0.0');
  });

  it('ignores package manifests outside declared workspace patterns', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ workspaces: ['packages/*'] }));
    writeWorkspacePkg(root, 'packages/app', JSON.stringify({ dependencies: { included: '^1.0.0' } }));
    writeWorkspacePkg(root, 'packages/app/nested', JSON.stringify({ dependencies: { nestedOnly: '^1.0.0' } }));
    writeWorkspacePkg(root, 'examples/demo', JSON.stringify({ dependencies: { exampleOnly: '^1.0.0' } }));

    const index = loadDependencies(root);

    expect(index.packages.map((pkg) => pkg.path)).toEqual(['.', 'packages/app']);
    expect(index.all.has('included')).toBe(true);
    expect(index.all.has('nestedOnly')).toBe(false);
    expect(index.all.has('exampleOnly')).toBe(false);
  });

  it('honors recursive and negative workspace patterns', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({
      workspaces: ['packages/**', '!packages/private/**', 'packages/private/allowed/**'],
    }));
    writeWorkspacePkg(root, 'packages/apps/web', JSON.stringify({ dependencies: { included: '^1.0.0' } }));
    writeWorkspacePkg(root, 'packages/private/internal', JSON.stringify({ dependencies: { excluded: '^1.0.0' } }));
    writeWorkspacePkg(
      root,
      'packages/private/allowed/ui',
      JSON.stringify({ dependencies: { reIncluded: '^1.0.0' } }),
    );

    const index = loadDependencies(root);

    expect(index.packages.map((pkg) => pkg.path)).toEqual([
      '.',
      'packages/apps/web',
      'packages/private/allowed/ui',
    ]);
    expect(index.all.has('included')).toBe(true);
    expect(index.all.has('excluded')).toBe(false);
    expect(index.all.has('reIncluded')).toBe(true);
  });

  it('reports declared leaf directories with missing package manifests', () => {
    const missingRoot = makeRoot();
    writePkg(missingRoot, JSON.stringify({ workspaces: ['packages/*'] }));
    fs.mkdirSync(path.join(missingRoot, 'packages', 'empty'), { recursive: true });
    expect(() => loadDependencies(missingRoot)).toThrow(
      /packages\/empty\/package\.json: workspace directory has no package\.json/,
    );

    const malformedWorkspaceRoot = makeRoot();
    writePkg(malformedWorkspaceRoot, JSON.stringify({ name: 'root' }));
    fs.writeFileSync(
      path.join(malformedWorkspaceRoot, 'pnpm-workspace.yaml'),
      'packages:\n  - ["packages/*"\n',
      'utf8',
    );
    writeWorkspacePkg(
      malformedWorkspaceRoot,
      'packages/app',
      JSON.stringify({ dependencies: { shouldNotLoad: '^1.0.0' } }),
    );
    expect(() => loadDependencies(malformedWorkspaceRoot)).toThrow(/pnpm-workspace\.yaml/);

    const malformedPackageRoot = makeRoot();
    writePkg(malformedPackageRoot, JSON.stringify({ workspaces: ['packages/*'] }));
    const malformedPath = path.join(malformedPackageRoot, 'packages', 'broken');
    fs.mkdirSync(malformedPath, { recursive: true });
    fs.writeFileSync(path.join(malformedPath, 'package.json'), '{invalid', 'utf8');
    expect(() => loadDependencies(malformedPackageRoot)).toThrow(/packages\/broken\/package\.json/);
  });

  it('rejects malformed Lerna declarations and paths outside the repository', () => {
    const malformedRoot = makeRoot();
    writePkg(malformedRoot, JSON.stringify({ name: 'lerna-root' }));
    fs.writeFileSync(path.join(malformedRoot, 'lerna.json'), JSON.stringify({ packages: 'modules/*' }), 'utf8');
    expect(() => loadDependencies(malformedRoot)).toThrow(/lerna\.json: expected an array/);

    const invalidPathRoot = makeRoot();
    writePkg(invalidPathRoot, JSON.stringify({ name: 'lerna-root' }));
    fs.writeFileSync(
      path.join(invalidPathRoot, 'lerna.json'),
      JSON.stringify({ packages: ['../outside/*'] }),
      'utf8',
    );
    expect(() => loadDependencies(invalidPathRoot)).toThrow(/lerna\.json.*escapes the repository/);
  });

  it('reports Lerna package patterns that match directories without package manifests', () => {
    const root = makeRoot();
    writePkg(root, JSON.stringify({ name: 'lerna-root' }));
    fs.writeFileSync(path.join(root, 'lerna.json'), JSON.stringify({ packages: ['modules/*'] }), 'utf8');
    fs.mkdirSync(path.join(root, 'modules', 'missing'), { recursive: true });

    expect(() => loadDependencies(root)).toThrow(
      /modules\/missing\/package\.json: workspace directory has no package\.json/,
    );
  });

  it('rejects malformed Rush declarations and missing project paths', () => {
    const malformedRoot = makeRoot();
    writePkg(malformedRoot, JSON.stringify({ name: 'rush-root' }));
    fs.writeFileSync(path.join(malformedRoot, 'rush.json'), JSON.stringify({ projects: [{}] }), 'utf8');
    expect(() => loadDependencies(malformedRoot)).toThrow(/rush\.json: each project must have/);

    const invalidPathRoot = makeRoot();
    writePkg(invalidPathRoot, JSON.stringify({ name: 'rush-root' }));
    fs.writeFileSync(
      path.join(invalidPathRoot, 'rush.json'),
      JSON.stringify({ projects: [{ projectFolderName: '../outside' }] }),
      'utf8',
    );
    expect(() => loadDependencies(invalidPathRoot)).toThrow(/rush\.json.*escapes the repository/);

    const missingPathRoot = makeRoot();
    writePkg(missingPathRoot, JSON.stringify({ name: 'rush-root' }));
    fs.writeFileSync(
      path.join(missingPathRoot, 'rush.json'),
      JSON.stringify({ projects: [{ projectFolderName: 'apps/missing' }] }),
      'utf8',
    );
    expect(() => loadDependencies(missingPathRoot)).toThrow(/rush\.json.*missing or has no package\.json/);
  });
});
