import { confirm } from '@inquirer/prompts';
import childProcess from 'child_process';

import { AIService } from '../core/ai/ai.service';
import { buildAIRequest } from '../core/ai/ai.request-builder';
import { commitSystemPrompt, commitUserPrompt } from '../ai/prompts';
import { getRepositoryContext } from '../ai/get-repository-context';

import { getStagedDiff, trimDiff, validateRepo } from '../utils/git';

import {
  spinner,
  printSuccess,
  printError,
  printHeader,
  printInfo,
  printDivider,
  printWarning,
  commandFailure,
} from '../utils/display';

const { execFileSync } = childProcess;

export async function commitCommand(): Promise<void> {
  try {
    try {
      await validateRepo();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      printError(message);
      process.exitCode = 1;
      return;
    }

    spinner.text = 'Reading staged changes…';
    spinner.start();

    let diff: string;
    try {
      diff = await getStagedDiff();
    } catch (err) {
      spinner.fail();
      const message = err instanceof Error ? err.message : String(err);
      printError(message);
      process.exitCode = 1;
      return;
    }

    const repoContext = getRepositoryContext();

    spinner.text = 'Generating commit message with AI…';
    let response;
    try {
      response = await AIService.chatWithFallback(
        buildAIRequest({
          systemPrompt: commitSystemPrompt(),
          userPrompt: commitUserPrompt(trimDiff(diff), repoContext),
        })
      );
    } catch (err) {
      spinner.fail();
      const message = err instanceof Error ? err.message : String(err);
      commandFailure(message);
      return;
    }

    const message = response.content;

    spinner.succeed();

    printHeader('Generated Commit Message');
    printInfo(message);
    printDivider();

    // State-changing confirmation: require an explicit opt-in. Defaulting to
    // yes would let a stray enter key create a commit the user did not intend.
    const useThis = await confirm({
      message: 'Use this commit message and create the commit?',
      default: false,
    });

    if (useThis) {
      try {
        execFileSync('git', ['commit', '-m', message], { stdio: 'inherit' });
        printSuccess('Commit created successfully!');
      } catch {
        printError('Failed to create commit.');
        process.exitCode = 1;
      }
    } else {
      printWarning('Commit cancelled. You can edit and run git commit manually.');
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    printError(message);
    process.exitCode = 1;
  }
}
