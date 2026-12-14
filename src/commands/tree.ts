import { buildFileInventory } from '../inspect/inventory';
import { formatRepositoryTree } from '../inspect/formatter';
import { buildRepositoryTree } from '../inspect/tree';
import { printError } from '../utils/display';

export function treeCommand(rootPath?: string): void {
  try {
    const inventory = buildFileInventory({ rootPath });
    const tree = buildRepositoryTree(inventory.files);
    console.log(formatRepositoryTree(inventory.root, tree, 3));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    printError(message);
    process.exitCode = 1;
    throw err;
  }
}
