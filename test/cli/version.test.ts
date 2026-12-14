import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import packageManifest from '../../package.json';

const manifestVersion = packageManifest.version;
const entrypointPath = path.join(process.cwd(), 'src', 'index.ts');

/**
 * Imports the real CLI entrypoint with a synthetic argv and captures everything
 * it prints, so the reported version is asserted through the actual wiring
 * instead of a re-implementation of it.
 */
async function runCli(argv: string[]): Promise<{ stdout: string; messages: string[] }> {
  vi.resetModules();

  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;
  process.argv = argv;

  // commander terminates the process on the --version/help paths; keep the test runner alive.
  const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

  try {
    await import('../../src/index');

    // The entrypoint reports the version synchronously, and restoring a spy clears
    // its recorded calls, so capture them before the spies are restored.
    return {
      stdout: stdoutSpy.mock.calls.map((call) => String(call[0])).join(''),
      messages: logSpy.mock.calls.map((call) => call.map(String).join(' ')),
    };
  } finally {
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
    exitSpy.mockRestore();
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
    logSpy.mockRestore();
  }
}

describe('CLI version', () => {
  it('reports the package.json version for --version', async () => {
    const { stdout } = await runCli(['node', 'gritch', '--version']);

    expect(stdout.trim()).toBe(manifestVersion);
  }, 30_000);

  // commander prints help and exits before the banner block, so process.exit is
  // stubbed here; this asserts the banner text is built from package metadata.
  it('renders the startup banner with the package.json version', async () => {
    const { messages } = await runCli(['node', 'gritch']);

    expect(messages.join('\n')).toContain(`gritch v${manifestVersion}`);
  }, 30_000);

  it('does not hardcode a version in the CLI entrypoint', () => {
    const source = fs.readFileSync(entrypointPath, 'utf8');

    // Any semver literal in the entrypoint would be a hardcoded CLI version.
    expect(source).not.toMatch(/\d+\.\d+\.\d+/);
  });

  it('reads the CLI version from the package manifest', () => {
    const source = fs.readFileSync(entrypointPath, 'utf8');

    expect(source).toContain("from '../package.json'");
  });
});
