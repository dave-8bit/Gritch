import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { detectArchitectureWithInventory } from '../../../src/inspect/architecture';
import { buildFileInventory } from '../../../src/inspect/inventory';
import { inspectRepository } from '../../../src/inspect/profile';
import type { RepositoryProfile } from '../../../src/inspect/profile';
import { resolveRepositoryIdentity } from '../../../src/core/repository/repository.identity';
import { RepositoryMemoryCoordinator } from '../../../src/core/repository/repository.memory';
import {
  InvalidRepositoryCacheError,
  RepositoryPersistenceError,
} from '../../../src/core/repository/repository.persistence';
import { CURRENT_SERIALIZATION_VERSION, type RepositorySnapshot } from '../../../src/core/repository/repository.snapshot';
import {
  CURRENT_INSPECTION_VERSION,
  observeRepositoryState,
  type RepositoryState,
} from '../../../src/core/repository/repository.state';
import { openRepositoryDatabase } from '../../../src/core/storage/sqlite.connection';
import { migrateRepositoryDatabase } from '../../../src/core/storage/sqlite.migrations';
import { SqliteRepositoryPersistence } from '../../../src/core/storage/sqlite.repository-persistence';
import {
  clearDependencyCache,
  loadDependencyInputs,
  type DependencyLoadResult,
} from '../../../src/inspect/dependencies';

const temporaryRoots: string[] = [];

function makeRoot(label: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `gritch-persistence-${label}-`));
  temporaryRoots.push(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    dependencies: { [`package-${label}`]: '1.0.0' },
  }));
  return root;
}

function makeWorkspaceRoot(label: string): string {
  const root = makeRoot(label);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: `workspace-${label}`,
    workspaces: ['packages/*'],
    dependencies: { rootDependency: '^1.0.0' },
  }));
  fs.mkdirSync(path.join(root, 'packages', 'web'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'packages', 'web', 'package.json'),
    JSON.stringify({ name: 'web', dependencies: { webDependency: '^1.0.0' } }),
  );
  return root;
}

function makeCachedProfile(root: string): RepositoryProfile {
  return {
    root,
    inventory: { fileCount: 0, totalSizeBytes: 0 },
    languages: { primary: 'TypeScript', secondary: [], confidence: 0, evidence: [] },
    frameworks: {
      primary: 'React',
      secondary: [],
      category: 'frontend',
      confidence: 0,
      evidence: [],
    },
    buildTools: { secondary: [], confidence: 0, evidence: [] },
    packageManager: { detected: 'unknown', confidence: 0, evidence: [] },
    dependencies: { dependencies: {}, devDependencies: {}, all: new Set(), packages: [] },
    testing: { primary: undefined, secondary: [], confidence: 0, evidence: [] },
    linting: { primary: undefined, secondary: [], confidence: 0, evidence: [] },
    formatting: { primary: undefined, secondary: [], confidence: 0, evidence: [] },
    database: { primary: undefined, secondary: [], confidence: 0, evidence: [] },
    orm: { primary: undefined, secondary: [], confidence: 0, evidence: [] },
    architecture: {
      monorepo: false,
      confidence: 0,
      evidence: [],
      directories: {
        apps: false,
        packages: false,
        libs: false,
        services: false,
        frontend: false,
        backend: false,
        api: false,
        functions: false,
      },
    },
    health: {
      score: 100,
      grade: 'Excellent',
      recommendations: [],
      evidence: [],
      present: [],
      missing: [],
    },
  };
}

function makeDependencyProfile(
  root: string,
  dependencyInputs?: DependencyLoadResult,
): RepositoryProfile {
  if (!dependencyInputs) throw new Error('Coordinator did not provide prepared dependency inputs');
  const profile = {
    ...makeCachedProfile(root),
    dependencies: dependencyInputs.index,
  };
  profile.architecture.directories.packages = fs.existsSync(path.join(root, 'packages')) &&
    fs.statSync(path.join(root, 'packages')).isDirectory();
  return profile;
}

function makeGitInputProfile(
  root: string,
  dependencyInputs?: DependencyLoadResult,
): RepositoryProfile {
  const profile = makeDependencyProfile(root, dependencyInputs);
  const inventory = buildFileInventory({ rootPath: root, maxDepth: 8, maxFiles: 100_000 });
  profile.inventory = {
    fileCount: inventory.files.length,
    totalSizeBytes: inventory.files.reduce((total, file) => total + (file.size ?? 0), 0),
  };
  profile.architecture = detectArchitectureWithInventory(root, inventory);
  return profile;
}

function makeCleanRepositoryState(
  root: string,
  snapshotReuseEligible: boolean,
): RepositoryState {
  const identity = resolveRepositoryIdentity(root);
  return {
    identity,
    headRevision: 'fixture-head',
    worktreeState: 'clean',
    status: {
      staged: [],
      modified: [],
      untracked: [],
      deleted: [],
      renamed: [],
      conflicted: [],
      ignored: [],
      entries: [],
      fingerprint: 'fixture-status',
    },
    inspectionVersion: CURRENT_INSPECTION_VERSION,
    snapshotReuseEligible,
  };
}

async function assertWorkspaceChangeRefreshesSnapshot(
  root: string,
  mutate: () => void,
  verify: (snapshot: RepositorySnapshot) => void,
): Promise<void> {
  const firstMemory = new RepositoryMemoryCoordinator({
    persistence: new SqliteRepositoryPersistence(),
    inspect: (_repositoryPath, dependencyInputs) => makeDependencyProfile(root, dependencyInputs),
  });
  const first = await firstMemory.getSnapshot(root);
  mutate();

  const inspectOnReload = vi.fn((
    _repositoryPath: string,
    dependencyInputs?: DependencyLoadResult,
  ) => makeDependencyProfile(root, dependencyInputs));
  const reloadedMemory = new RepositoryMemoryCoordinator({
    persistence: new SqliteRepositoryPersistence(),
    inspect: inspectOnReload,
  });
  const refreshed = await reloadedMemory.getSnapshot(root);

  expect(inspectOnReload).toHaveBeenCalledTimes(1);
  expect(refreshed.dependencyInputFingerprint).not.toBe(first.dependencyInputFingerprint);
  verify(refreshed);
}

function makeSnapshot(root: string, sourceRevision = 'a'.repeat(40)): RepositorySnapshot {
  const dependencyInputs = loadDependencyInputs(root);
  return {
    identity: resolveRepositoryIdentity(root),
    sourceRevision,
    dependencyInputFingerprint: dependencyInputs.inputFingerprint,
    repositoryState: {
      headRevision: sourceRevision,
      worktreeState: 'clean',
      statusFingerprint: 'clean-fingerprint',
      inspectionVersion: CURRENT_INSPECTION_VERSION,
    },
    capturedAt: '2026-09-03T12:00:00.000Z',
    serializationVersion: CURRENT_SERIALIZATION_VERSION,
    profile: inspectRepository(root, dependencyInputs),
  };
}

function readRow(root: string): Record<string, unknown> | undefined {
  const database = openRepositoryDatabase(root);
  const row = database.prepare('SELECT * FROM repository_snapshots').get() as Record<string, unknown> | undefined;
  database.close();
  return row;
}

afterEach(() => {
  clearDependencyCache();
  while (temporaryRoots.length > 0) {
    fs.rmSync(temporaryRoots.pop()!, { recursive: true, force: true });
  }
});

describe('SqliteRepositoryPersistence', () => {
  it('returns undefined for a missing snapshot and uses the repository database', () => {
    const root = makeRoot('missing');
    const identity = resolveRepositoryIdentity(root);
    const persistence = new SqliteRepositoryPersistence();

    expect(persistence.load(identity)).toBeUndefined();
    expect(fs.existsSync(path.join(root, '.gritch', 'repository.sqlite'))).toBe(true);
  });

  it('saves and loads a snapshot with all database fields and Set reconstruction', () => {
    const root = makeRoot('save');
    const snapshot = makeSnapshot(root);
    const persistence = new SqliteRepositoryPersistence();

    persistence.save(snapshot);
    const loaded = persistence.load(snapshot.identity);
    const row = readRow(root);

    expect(loaded).toEqual(snapshot);
    expect(loaded?.profile.dependencies.all).toBeInstanceOf(Set);
    expect(row).toMatchObject({
      repository_key: snapshot.identity.key,
      root_path: snapshot.identity.root,
      source_revision: snapshot.sourceRevision,
      serialization_version: CURRENT_SERIALIZATION_VERSION,
      captured_at: snapshot.capturedAt,
    });
    expect(typeof row?.profile_json).toBe('string');
  });

  it('reloads workspace dependency attribution through repository memory and SQLite', async () => {
    const root = makeRoot('workspace-memory');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      workspaces: ['packages/*'],
      dependencies: { rootDependency: '^1.0.0' },
    }));
    fs.mkdirSync(path.join(root, 'packages', 'web'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'packages', 'web', 'package.json'),
      JSON.stringify({
        name: 'web',
        dependencies: { shared: '^2.0.0' },
        devDependencies: { vite: '^5.0.0' },
      }),
    );
    const repositoryState = makeCleanRepositoryState(root, true);

    const firstMemory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect: inspectRepository,
      observeState: async () => repositoryState,
    });
    const first = await firstMemory.getSnapshot(root);

    expect(first.profile.dependencies.dependencies).toMatchObject({
      rootDependency: '^1.0.0',
      shared: '^2.0.0',
    });
    expect(first.profile.dependencies.packages.map((pkg) => pkg.path)).toEqual(['.', 'packages/web']);

    const inspectOnReload = vi.fn(() => {
      throw new Error('repository profile should be loaded from SQLite, not rescanned');
    });
    const reloadedMemory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect: inspectOnReload,
      observeState: async () => repositoryState,
    });
    const reloaded = await reloadedMemory.getSnapshot(root);

    expect(inspectOnReload).not.toHaveBeenCalled();
    expect(reloaded.profile.dependencies.packages).toEqual(first.profile.dependencies.packages);
    expect(reloaded.profile.dependencies.packages[1].dependencies.shared).toBe('^2.0.0');
    expect(reloaded.profile.dependencies.packages[1].devDependencies.vite).toBe('^5.0.0');
  });

  it('refreshes non-Git profile inputs after file, directory, and config changes', async () => {
    const root = makeRoot('non-git-profile-inputs');
    const inspect = vi.fn((repositoryPath: string, dependencyInputs?: DependencyLoadResult) =>
      inspectRepository(repositoryPath, dependencyInputs));
    const memory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect,
    });

    const first = await memory.getSnapshot(root);
    const sourcePath = path.join(root, 'source.ts');
    fs.writeFileSync(sourcePath, 'export const value = 1;\n');
    fs.mkdirSync(path.join(root, 'apps'));
    fs.writeFileSync(path.join(root, 'nx.json'), '{}');

    const added = await memory.getSnapshot(root);
    expect(added.profile.inventory.fileCount).toBe(first.profile.inventory.fileCount + 2);
    expect(added.profile.languages.primary).toBe('TypeScript');
    expect(added.profile.architecture.directories.apps).toBe(true);
    expect(added.profile.architecture.workspaceManager).toBe('nx');

    fs.writeFileSync(sourcePath, 'export const value = 2;\n');
    const contentChanged = await memory.getSnapshot(root);
    expect(contentChanged).not.toBe(added);

    fs.renameSync(sourcePath, path.join(root, 'source.js'));
    const renamed = await memory.getSnapshot(root);
    expect(renamed.profile.languages.primary).toBe('JavaScript');

    fs.rmSync(path.join(root, 'source.js'));
    fs.rmSync(path.join(root, 'nx.json'));
    fs.rmdirSync(path.join(root, 'apps'));
    const removed = await memory.getSnapshot(root);
    expect(removed.profile.inventory.fileCount).toBe(first.profile.inventory.fileCount);
    expect(removed.profile.architecture.directories.apps).toBe(false);
    expect(removed.profile.architecture.workspaceManager).toBeUndefined();
    expect(inspect).toHaveBeenCalledTimes(5);
  }, 20_000);

  it('invalidates persisted workspace data when the root package manifest changes in a non-Git repository', async () => {
    const root = makeWorkspaceRoot('root-change');

    await assertWorkspaceChangeRefreshesSnapshot(
      root,
      () => fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
        name: 'workspace-root-change',
        workspaces: ['packages/*'],
        dependencies: { changedRoot: '^2.0.0' },
      })),
      (snapshot) => {
        expect(snapshot.profile.dependencies.dependencies.changedRoot).toBe('^2.0.0');
        expect(snapshot.profile.dependencies.dependencies.rootDependency).toBeUndefined();
      },
    );
  });

  it('invalidates persisted workspace data when a package manifest changes in a non-Git repository', async () => {
    const root = makeWorkspaceRoot('package-change');

    await assertWorkspaceChangeRefreshesSnapshot(
      root,
      () => fs.writeFileSync(
        path.join(root, 'packages', 'web', 'package.json'),
        JSON.stringify({ name: 'web', dependencies: { changedWeb: '^2.0.0' } }),
      ),
      (snapshot) => {
        expect(snapshot.profile.dependencies.all.has('changedWeb')).toBe(true);
        expect(snapshot.profile.dependencies.all.has('webDependency')).toBe(false);
      },
    );
  });

  it('invalidates persisted workspace data when workspace declarations change', async () => {
    const root = makeWorkspaceRoot('declaration-change');
    fs.mkdirSync(path.join(root, 'apps', 'site'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'apps', 'site', 'package.json'),
      JSON.stringify({ dependencies: { siteDependency: '^3.0.0' } }),
    );

    await assertWorkspaceChangeRefreshesSnapshot(
      root,
      () => fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
        name: 'workspace-declaration-change',
        workspaces: ['apps/*'],
      })),
      (snapshot) => {
        expect(snapshot.profile.dependencies.all.has('siteDependency')).toBe(true);
        expect(snapshot.profile.dependencies.all.has('webDependency')).toBe(false);
      },
    );
  });

  it('invalidates persisted workspace data when a package is added', async () => {
    const addedRoot = makeWorkspaceRoot('package-added');
    await assertWorkspaceChangeRefreshesSnapshot(
      addedRoot,
      () => {
        fs.mkdirSync(path.join(addedRoot, 'packages', 'new'), { recursive: true });
        fs.writeFileSync(
          path.join(addedRoot, 'packages', 'new', 'package.json'),
          JSON.stringify({ dependencies: { addedDependency: '^1.0.0' } }),
        );
      },
      (snapshot) => expect(snapshot.profile.dependencies.all.has('addedDependency')).toBe(true),
    );
  });

  it('invalidates persisted workspace data when a package is removed', async () => {
    const removedRoot = makeWorkspaceRoot('package-removed');
    await assertWorkspaceChangeRefreshesSnapshot(
      removedRoot,
      () => fs.rmSync(path.join(removedRoot, 'packages', 'web'), { recursive: true, force: true }),
      (snapshot) => {
        expect(snapshot.profile.dependencies.packages.map((pkg) => pkg.path)).toEqual(['.']);
        expect(snapshot.profile.dependencies.all.has('webDependency')).toBe(false);
      },
    );
  });

  it('invalidates persisted data when workspace manifests change with clean Git state', async () => {
    const root = makeWorkspaceRoot('ignored-manifest');
    fs.mkdirSync(path.join(root, 'packages', 'old'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'packages', 'old', 'package.json'),
      JSON.stringify({ dependencies: { oldDependency: '^1.0.0' } }),
    );
    fs.writeFileSync(path.join(root, '.gitignore'), '.gritch/\npackages/*/package.json\n');
    const repositoryState = makeCleanRepositoryState(root, true);

    const firstMemory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect: (_repositoryPath, dependencyInputs) => makeDependencyProfile(root, dependencyInputs),
      observeState: async () => repositoryState,
    });

    const first = await firstMemory.getSnapshot(root);
    fs.writeFileSync(
      path.join(root, 'packages', 'web', 'package.json'),
      JSON.stringify({ name: 'web', dependencies: { ignoredChange: '^4.0.0' } }),
    );
    fs.mkdirSync(path.join(root, 'packages', 'added'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'packages', 'added', 'package.json'),
      JSON.stringify({ dependencies: { ignoredAddition: '^1.0.0' } }),
    );
    fs.rmSync(path.join(root, 'packages', 'old'), { recursive: true, force: true });

    const inspectOnReload = vi.fn((
      _repositoryPath: string,
      dependencyInputs?: DependencyLoadResult,
    ) => makeDependencyProfile(root, dependencyInputs));
    const secondMemory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect: inspectOnReload,
      observeState: async () => repositoryState,
    });
    const second = await secondMemory.getSnapshot(root);

    expect(inspectOnReload).toHaveBeenCalledTimes(1);
    expect(second.dependencyInputFingerprint).not.toBe(first.dependencyInputFingerprint);
    expect(second.profile.dependencies.all.has('ignoredChange')).toBe(true);
    expect(second.profile.dependencies.all.has('webDependency')).toBe(false);
    expect(second.profile.dependencies.all.has('ignoredAddition')).toBe(true);
    expect(second.profile.dependencies.all.has('oldDependency')).toBe(false);
  });

  it('refreshes SQLite snapshots across real Git-ignored profile input changes', async () => {
    const root = makeRoot('git-ignored-profile-inputs');
    fs.writeFileSync(path.join(root, '.gitignore'), '.gritch/\nignored-source.ts\nnx.json\n');
    fs.writeFileSync(path.join(root, 'ignored-source.ts'), 'export const value = 1;\n');
    execFileSync('git', ['init', '--quiet'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['add', '.gitignore', 'package.json'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', [
      '-c', 'user.name=Gritch Test',
      '-c', 'user.email=gritch-test@example.invalid',
      'commit', '--quiet', '-m', 'Create ignored-input fixture',
    ], { cwd: root, stdio: 'ignore' });

    const observedStates: RepositoryState[] = [];
    const inspect = vi.fn((repositoryPath: string, dependencyInputs?: DependencyLoadResult) =>
      makeGitInputProfile(repositoryPath, dependencyInputs));
    const memory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect,
      observeState: async (repositoryPath) => {
        const state = await observeRepositoryState(repositoryPath);
        observedStates.push(state);
        return state;
      },
    });

    const initial = await memory.getSnapshot(root);
    expect(initial.repositoryState.worktreeState).toBe('clean');
    expect(observedStates[0].status.ignored).toContain('ignored-source.ts');
    expect(observedStates[0].snapshotReuseEligible).toBe(false);

    fs.writeFileSync(
      path.join(root, 'ignored-source.ts'),
      'export const value = "changed ignored source";\n',
    );
    fs.writeFileSync(path.join(root, 'nx.json'), '{}');
    const added = await memory.getSnapshot(root);
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(added.profile.inventory.fileCount).toBe(initial.profile.inventory.fileCount + 1);
    expect(added.profile.languages.primary).toBe('TypeScript');
    expect(added.profile.architecture.workspaceManager).toBe('nx');
    expect(added.profile.inventory.totalSizeBytes).toBeGreaterThan(initial.profile.inventory.totalSizeBytes);
    expect(observedStates[1].worktreeState).toBe('clean');
    expect(observedStates[1].status.ignored).toEqual(expect.arrayContaining(['ignored-source.ts', 'nx.json']));
    expect(observedStates[1].snapshotReuseEligible).toBe(false);

    fs.rmSync(path.join(root, 'ignored-source.ts'));
    fs.rmSync(path.join(root, 'nx.json'));

    const removed = await memory.getSnapshot(root);
    expect(inspect).toHaveBeenCalledTimes(3);
    expect(removed.profile.inventory.fileCount).toBeLessThan(added.profile.inventory.fileCount);
    expect(removed.profile.architecture.workspaceManager).toBeUndefined();
    expect(observedStates[2].worktreeState).toBe('clean');
    expect(observedStates[2].snapshotReuseEligible).toBe(true);
  }, 60_000);

  it('refreshes a clean snapshot after profile-visible ignored source and config changes', async () => {
    const root = makeRoot('ignored-profile-inputs');
    fs.writeFileSync(path.join(root, '.gitignore'), '.gritch/\n*.ts\nnx.json\n');
    fs.writeFileSync(path.join(root, 'ignored-source.ts'), 'export const value = 1;\n');
    const initialRepositoryState = makeCleanRepositoryState(root, true);
    const firstMemory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect: () => makeCachedProfile(root),
      observeState: async () => initialRepositoryState,
    });
    const first = await firstMemory.getSnapshot(root);

    const inspect = vi.fn((repositoryPath: string, dependencyInputs?: DependencyLoadResult) =>
      inspectRepository(repositoryPath, dependencyInputs));
    const memory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect,
      observeState: async () => makeCleanRepositoryState(root, false),
    });
    expect(first.repositoryState.worktreeState).toBe('clean');

    fs.writeFileSync(path.join(root, 'ignored-source.ts'), 'export const value = 2;\n');
    fs.writeFileSync(path.join(root, 'nx.json'), '{}');
    const changed = await memory.getSnapshot(root);
    expect(changed.profile.inventory.fileCount).toBeGreaterThan(first.profile.inventory.fileCount);
    expect(changed.profile.architecture.workspaceManager).toBe('nx');
    expect(changed).not.toBe(first);
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it('does not reuse a persisted snapshot when fingerprint traversal fails', async () => {
    const root = makeWorkspaceRoot('fingerprint-failure');
    const firstMemory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
    });
    await firstMemory.getSnapshot(root);

    const inspectOnReload = vi.fn((
      repositoryPath: string,
      dependencyInputs?: DependencyLoadResult,
    ) => inspectRepository(repositoryPath, dependencyInputs));
    const secondMemory = new RepositoryMemoryCoordinator({
      persistence: new SqliteRepositoryPersistence(),
      inspect: inspectOnReload,
    });
    const readdirSpy = vi.spyOn(fs, 'readdirSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    });

    try {
      await expect(secondMemory.getSnapshot(root)).rejects.toThrow(/Could not list directory.*EACCES/);
      expect(inspectOnReload).not.toHaveBeenCalled();
    } finally {
      readdirSpy.mockRestore();
    }
  });

  it('replaces an existing snapshot atomically', () => {
    const root = makeRoot('replace');
    const first = makeSnapshot(root, 'a'.repeat(40));
    const second = makeSnapshot(root, 'b'.repeat(40));
    const persistence = new SqliteRepositoryPersistence();

    persistence.save(first);
    persistence.save(second);

    expect(persistence.load(first.identity)?.sourceRevision).toBe(second.sourceRevision);
  });

  it('preserves the previous snapshot when replacement fails', () => {
    const root = makeRoot('transaction');
    const first = makeSnapshot(root);
    const setup = migrateRepositoryDatabase(root);
    setup.exec(`
      CREATE TRIGGER reject_snapshot_update
      BEFORE UPDATE ON repository_snapshots
      BEGIN SELECT RAISE(ABORT, 'replacement rejected'); END
    `);
    setup.close();

    const persistence = new SqliteRepositoryPersistence();
    persistence.save(first);
    expect(() => persistence.save(makeSnapshot(root, 'b'.repeat(40)))).toThrow(RepositoryPersistenceError);
    expect(persistence.load(first.identity)?.sourceRevision).toBe(first.sourceRevision);
  });

  it('does not modify the stored snapshot when serialization fails', () => {
    const root = makeRoot('serialization');
    const first = makeSnapshot(root);
    const invalid = { ...first, serializationVersion: CURRENT_SERIALIZATION_VERSION + 1 };
    const persistence = new SqliteRepositoryPersistence();
    persistence.save(first);

    expect(() => persistence.save(invalid)).toThrow(InvalidRepositoryCacheError);
    expect(persistence.load(first.identity)?.sourceRevision).toBe(first.sourceRevision);
  });

  it('rejects corrupt, unsupported, and malformed rows as invalid cache', () => {
    const root = makeRoot('invalid');
    const snapshot = makeSnapshot(root);
    const persistence = new SqliteRepositoryPersistence();
    persistence.save(snapshot);

    const database = openRepositoryDatabase(root);
    database.prepare('UPDATE repository_snapshots SET profile_json = ?').run('{not-json');
    database.close();
    expect(() => persistence.load(snapshot.identity)).toThrow(InvalidRepositoryCacheError);

    persistence.save(snapshot);
    const future = openRepositoryDatabase(root);
    future.prepare('UPDATE repository_snapshots SET serialization_version = ?').run(CURRENT_SERIALIZATION_VERSION + 1);
    future.close();
    expect(() => persistence.load(snapshot.identity)).toThrow(InvalidRepositoryCacheError);
  });

  it('rejects invalid database row fields', () => {
    const root = makeRoot('row');
    const snapshot = makeSnapshot(root);
    const persistence = new SqliteRepositoryPersistence();
    persistence.save(snapshot);
    const database = openRepositoryDatabase(root);

    database.prepare('UPDATE repository_snapshots SET serialization_version = ?').run('invalid');
    database.close();
    expect(() => persistence.load(snapshot.identity)).toThrow(InvalidRepositoryCacheError);
  });

  it('clears only the selected repository snapshot and safely clears missing rows', () => {
    const firstRoot = makeRoot('first');
    const secondRoot = makeRoot('second');
    const first = makeSnapshot(firstRoot);
    const second = makeSnapshot(secondRoot);
    const persistence = new SqliteRepositoryPersistence();
    persistence.save(first);
    persistence.save(second);

    persistence.clear(first.identity);
    persistence.clear(first.identity);

    expect(persistence.load(first.identity)).toBeUndefined();
    expect(persistence.load(second.identity)).toEqual(second);
  });

  it('keeps separate repository databases and snapshots isolated', () => {
    const firstRoot = makeRoot('isolated-a');
    const secondRoot = makeRoot('isolated-b');
    const first = makeSnapshot(firstRoot);
    const second = makeSnapshot(secondRoot);
    const persistence = new SqliteRepositoryPersistence();
    persistence.save(first);
    persistence.save(second);

    expect(persistence.load(first.identity)?.identity).toEqual(first.identity);
    expect(persistence.load(second.identity)?.identity).toEqual(second.identity);
    expect(path.join(firstRoot, '.gritch', 'repository.sqlite')).not.toBe(path.join(secondRoot, '.gritch', 'repository.sqlite'));
  });

  it('wraps database failures as persistence failures', () => {
    const root = makeRoot('failure');
    fs.writeFileSync(path.join(root, '.gritch'), 'not a directory');
    const persistence = new SqliteRepositoryPersistence();

    expect(() => persistence.load(resolveRepositoryIdentity(root))).toThrow(RepositoryPersistenceError);
  });
});
