import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';

import { analyzeApplication } from '../../src/inspect/application';
import { buildFileInventory } from '../../src/inspect/inventory';

function makeRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gritch-application-'));
}

function writeFile(root: string, relativePath: string, contents: string): void {
  const fullPath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, contents, 'utf8');
}

describe('application analysis', () => {
  it('uses package metadata and source imports as evidence', () => {
    const root = makeRoot();
    writeFile(root, 'package.json', JSON.stringify({
      description: 'A focused task management web application',
      main: 'dist/server.js',
    }));
    writeFile(root, 'src/server.ts', "import { app } from './app';\n");
    writeFile(root, 'src/app.ts', "export const app = {};\n");
    writeFile(root, 'dist/server.js', 'console.log("server");');

    const inventory = buildFileInventory({ rootPath: root, maxDepth: 8, maxFiles: 1000 });
    const application = analyzeApplication(root, inventory);

    expect(application.purpose).toBe('A focused task management web application');
    expect(application.entryPoints).toEqual(
      expect.arrayContaining(['dist/server.js', 'src/app.ts', 'src/server.ts']),
    );
    expect(application.relationships).toContainEqual({
      from: 'src/server.ts',
      to: 'src/app.ts',
      kind: 'import',
    });
  });

  it('does not infer purpose from a repository or package name', () => {
    const root = makeRoot();
    writeFile(root, 'package.json', JSON.stringify({ name: 'weather-dashboard' }));
    writeFile(root, 'src/index.ts', 'export {}');

    const inventory = buildFileInventory({ rootPath: root, maxDepth: 8, maxFiles: 1000 });
    const application = analyzeApplication(root, inventory);

    expect(application.purpose).toBeUndefined();
  });
});
