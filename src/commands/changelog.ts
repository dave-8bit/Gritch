import fs from 'fs';
import path from 'path';

import { AIService } from '../core/ai/ai.service';
import { buildAIRequest } from '../core/ai/ai.request-builder';
import { changelogSystemPrompt, changelogUserPrompt } from '../ai/prompts';

import { getCommitsBetween, validateRepo, resolveRepoRoot } from '../utils/git';
import {
  spinner,
  printError,
  printHeader,
  printSuccess,
  printInfo,
  printDivider,
  commandFailure,
} from '../utils/display';

export interface ChangelogWriteOptions {
  /** If true, overwrite an existing changelog without prompting. Default false. */
  overwrite?: boolean;
  /** Repository root used to resolve changelog output. Defaults to resolved repo root. */
  rootPath?: string;
}

export async function changelogCommand(
  from: string,
  to: string,
  options: ChangelogWriteOptions = {},
): Promise<void> {
  try {
    try {
      await validateRepo(options.rootPath);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      commandFailure(message);
      return;
    }

    const root = options.rootPath ? resolveRepoRoot(options.rootPath).root : process.cwd();
    const changelogPath = path.join(root, 'CHANGELOG.md');

    spinner.text = `Fetching commits between \`${from}\` and \`${to}\`…`;
    spinner.start();

    let commits: string;
    try {
      commits = await getCommitsBetween(from, to, root);
    } catch (err) {
      spinner.fail();
      const message = err instanceof Error ? err.message : String(err);
      commandFailure(message);
      return;
    }

    spinner.text = 'Generating changelog with AI…';
    let response;
    try {
      response = await AIService.chatWithFallback(
        buildAIRequest({
          systemPrompt: changelogSystemPrompt(),
          userPrompt: changelogUserPrompt(commits, from, to),
        })
      );
    } catch (err) {
      spinner.fail();
      const message = err instanceof Error ? err.message : String(err);
      commandFailure(message);
      return;
    }
    const changelog = response.content;


    spinner.succeed();

    printHeader('Generated Changelog');
    printInfo(changelog);
    printDivider();

    // Never silently overwrite an existing changelog.
    let exists = false;
    try {
      exists = fs.existsSync(changelogPath);
    } catch {
      exists = false;
    }

    if (exists && !options.overwrite) {
      commandFailure(
        `Refusing to overwrite existing changelog at ${changelogPath}. ` +
          'Pass --overwrite (or call with overwrite: true) to replace it.',
      );
      return;
    }

    try {
      fs.writeFileSync(changelogPath, `# Changelog\n\n${changelog}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      commandFailure(`Could not write changelog to ${changelogPath}: ${message}`);
      return;
    }

    printSuccess(`CHANGELOG.md written to ${root}!`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    commandFailure(message);
  }
}
