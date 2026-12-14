import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/git', () => ({
  validateRepo: vi.fn().mockResolvedValue(undefined),
  getCommitsBetween: vi.fn().mockResolvedValue('feat: abc123 — Add feature'),
  resolveRepoRoot: vi.fn((input?: string) => ({
    root: input ? path.resolve(input) : process.cwd(),
  })),
}));

vi.mock('../../src/core/ai/ai.service', () => ({
  AIService: {
    chatWithFallback: vi.fn().mockResolvedValue({ content: '## What changed\n\n- Add feature' }),
  },
}));

vi.mock('../../src/core/ai/ai.request-builder', () => ({
  buildAIRequest: vi.fn((request: unknown) => request),
}));

vi.mock('../../src/ai/prompts', () => ({
  changelogSystemPrompt: vi.fn(() => 'system'),
  changelogUserPrompt: vi.fn(() => 'user'),
}));

vi.mock('../../src/utils/display', () => ({
  spinner: {
    text: '',
    start: vi.fn(),
    succeed: vi.fn(),
    fail: vi.fn(),
  },
  printError: vi.fn(),
  commandFailure: vi.fn((message: string) => {
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }),
  printHeader: vi.fn(),
  printSuccess: vi.fn(),
  printInfo: vi.fn(),
  printDivider: vi.fn(),
}));

import { changelogCommand } from '../../src/commands/changelog';

describe('changelog command', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'gritch-changelog-'));
    process.exitCode = undefined;
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    process.exitCode = undefined;
  });

  it('refuses to overwrite an existing changelog', async () => {
    const changelogPath = path.join(root, 'CHANGELOG.md');
    fs.writeFileSync(changelogPath, 'existing content');

    await changelogCommand('v1', 'v2', { rootPath: root });

    expect(fs.readFileSync(changelogPath, 'utf8')).toBe('existing content');
    expect(process.exitCode).toBe(1);
  });

  it('writes at the repository root when overwrite is explicit', async () => {
    await changelogCommand('v1', 'v2', { rootPath: root, overwrite: true });

    const changelogPath = path.join(root, 'CHANGELOG.md');
    expect(fs.readFileSync(changelogPath, 'utf8')).toContain('## What changed');
  });
});
