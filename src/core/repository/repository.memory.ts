import fs from 'node:fs';
import path from 'node:path';

import { inspectRepository, type RepositoryProfile } from '../../inspect/profile';
import {
  prepareDependencyInputs,
  type DependencyLoadResult,
  type PreparedDependencyInputs,
} from '../../inspect/dependencies';
import { SqliteRepositoryPersistence } from '../storage/sqlite.repository-persistence';
import {
  InvalidRepositoryCacheError,
  RepositoryPersistenceError,
  type RepositoryPersistence,
} from './repository.persistence';
import { resolveRepositoryIdentity, type RepositoryIdentity } from './repository.identity';
import {
  CURRENT_SERIALIZATION_VERSION,
  type PersistedRepositoryState,
  type RepositorySnapshot,
} from './repository.snapshot';
import { observeRepositoryState, type RepositoryState } from './repository.state';

export interface RepositoryMemory {
  getSnapshot(repositoryPath?: string): Promise<RepositorySnapshot>;
  refresh(repositoryPath?: string): Promise<RepositorySnapshot>;
}

export interface RepositoryMemoryDependencies {
  persistence: RepositoryPersistence;
  inspect: (repositoryPath: string, dependencyInputs?: DependencyLoadResult) => RepositoryProfile;
  prepareDependencyInputs: (repositoryPath: string) => PreparedDependencyInputs;
  resolveIdentity: (repositoryPath?: string) => RepositoryIdentity;
  observeState: (repositoryPath: string) => Promise<RepositoryState>;
}

export type RepositoryMemoryOptions = Partial<RepositoryMemoryDependencies>;

function matchesCurrentRepository(
  snapshot: RepositorySnapshot,
  identity: RepositoryIdentity,
  state: PersistedRepositoryState,
  dependencyInputFingerprint: string,
  snapshotReuseEligible: boolean,
): boolean {
  if (!snapshotReuseEligible || state.worktreeState !== 'clean') return false;

  return snapshot.identity.root === identity.root &&
    snapshot.identity.key === identity.key &&
    snapshot.sourceRevision === state.headRevision &&
    snapshot.dependencyInputFingerprint === dependencyInputFingerprint &&
    snapshot.serializationVersion === CURRENT_SERIALIZATION_VERSION &&
    snapshot.repositoryState.worktreeState === state.worktreeState &&
    snapshot.repositoryState.headRevision === state.headRevision &&
    snapshot.repositoryState.statusFingerprint === state.statusFingerprint &&
    snapshot.repositoryState.inspectionVersion === state.inspectionVersion;
}

function profileDirectoriesMatch(snapshot: RepositorySnapshot, repositoryRoot: string): boolean {
  for (const [directoryName, expected] of Object.entries(snapshot.profile.architecture.directories)) {
    const directoryPath = path.join(repositoryRoot, directoryName);
    let exists = false;
    try {
      fs.statSync(directoryPath);
      exists = true;
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error
        ? String((error as NodeJS.ErrnoException).code)
        : undefined;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not validate repository profile path ${directoryPath}: ${detail}`);
      }
    }

    if (expected !== exists) return false;
  }

  return true;
}

export class RepositoryMemoryCoordinator implements RepositoryMemory {
  private readonly dependencies: RepositoryMemoryDependencies;

  constructor(options: RepositoryMemoryOptions = {}) {
    this.dependencies = {
      persistence: options.persistence ?? new SqliteRepositoryPersistence(),
      inspect: options.inspect ?? inspectRepository,
      prepareDependencyInputs: options.prepareDependencyInputs ?? prepareDependencyInputs,
      resolveIdentity: options.resolveIdentity ?? resolveRepositoryIdentity,
      observeState: options.observeState ?? observeRepositoryState,
    };
  }

  async getSnapshot(repositoryPath?: string): Promise<RepositorySnapshot> {
    const identity = this.dependencies.resolveIdentity(repositoryPath);
    const observed = await this.dependencies.observeState(identity.root);
    const preparedDependencyInputs = this.dependencies.prepareDependencyInputs(identity.root);
    const state: PersistedRepositoryState = {
      headRevision: observed.headRevision,
      worktreeState: observed.worktreeState,
      statusFingerprint: observed.status.fingerprint,
      inspectionVersion: observed.inspectionVersion,
    };

    let persisted: RepositorySnapshot | undefined;
    try {
      persisted = this.dependencies.persistence.load(identity);
    } catch (error) {
      if (!(error instanceof InvalidRepositoryCacheError) &&
          !(error instanceof RepositoryPersistenceError)) {
        throw error;
      }
    }

    if (persisted && matchesCurrentRepository(
      persisted,
      identity,
      state,
      preparedDependencyInputs.inputFingerprint,
      observed.snapshotReuseEligible,
    ) && profileDirectoriesMatch(persisted, identity.root)) {
      return persisted;
    }

    return this.createFreshSnapshot(identity, state, preparedDependencyInputs.load());
  }

  async refresh(repositoryPath?: string): Promise<RepositorySnapshot> {
    const identity = this.dependencies.resolveIdentity(repositoryPath);
    const observed = await this.dependencies.observeState(identity.root);
    const dependencyInputs = this.dependencies.prepareDependencyInputs(identity.root).load();
    const state: PersistedRepositoryState = {
      headRevision: observed.headRevision,
      worktreeState: observed.worktreeState,
      statusFingerprint: observed.status.fingerprint,
      inspectionVersion: observed.inspectionVersion,
    };

    return this.createFreshSnapshot(identity, state, dependencyInputs);
  }

  private async createFreshSnapshot(
    identity: RepositoryIdentity,
    repositoryState: PersistedRepositoryState,
    dependencyInputs: DependencyLoadResult,
  ): Promise<RepositorySnapshot> {
    const snapshot: RepositorySnapshot = {
      identity,
      sourceRevision: repositoryState.headRevision,
      dependencyInputFingerprint: dependencyInputs.inputFingerprint,
      repositoryState,
      capturedAt: new Date().toISOString(),
      serializationVersion: CURRENT_SERIALIZATION_VERSION,
      profile: this.dependencies.inspect(identity.root, dependencyInputs),
    };

    try {
      this.dependencies.persistence.save(snapshot);
    } catch (error) {
      if (!(error instanceof RepositoryPersistenceError)) {
        throw error;
      }
    }

    return snapshot;
  }
}

export function createRepositoryMemory(options: RepositoryMemoryOptions = {}): RepositoryMemory {
  return new RepositoryMemoryCoordinator(options);
}