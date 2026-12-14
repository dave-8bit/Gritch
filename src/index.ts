#!/usr/bin/env node
import 'dotenv/config';
import chalk from 'chalk';
import { Command } from 'commander';


import { commitCommand } from './commands/commit';
import { reviewCommand } from './commands/review';
import { changelogCommand } from './commands/changelog';
import { explainCommand } from './commands/explain';
import { inspectCommand } from './commands/inspect';
import { contextCommand } from './commands/context';
import { architectureCommand } from './commands/architecture';
import { dependenciesCommand } from './commands/dependencies';
import { statsCommand } from './commands/stats';
import { doctorCommand } from './commands/doctor';
import { treeCommand } from './commands/tree';
import { historyCommand } from './commands/history';

// The package manifest is the single source of truth for the CLI version.
import packageManifest from '../package.json';

const cliVersion = packageManifest.version;

const program = new Command();

program.addHelpText(
  'after',
  '\nExamples:\n' +
  '  gritch commit\n' +
  '  gritch review --language typescript\n' +
  '  gritch changelog <from-ref> <to-ref> --overwrite\n' +
  '  gritch inspect .\n',
);


program
  .name('gritch')
  .version(cliVersion)
  .description('AI-powered Git assistant CLI')
  .option('--quiet', 'Suppress progress and nonessential output')
  .option('--verbose', 'Show additional operational diagnostics');

const quiet = process.argv.includes('--quiet');
const verbose = process.argv.includes('--verbose');
if (quiet) process.env.GRITCH_QUIET = '1';
if (verbose) process.env.GRITCH_VERBOSE = '1';


program
  .command('commit')
  .description('Generate an AI commit message from staged changes')
  .addHelpText('after', '\nBehavior:\n  Reads only staged changes and asks before creating the commit.\n  Canceling leaves the staged changes untouched.\n\nExample:\n  gritch commit')
  .action(async () => {
    await commitCommand();
  });

program
  .command('review')
  .description('Review staged changes before pushing')
  .option('--language <lang>', 'Programming language of the code', 'typescript')
  .addHelpText('after', '\nBehavior:\n  Reviews staged evidence and exits with a nonzero status for an invalid or failed review.\n\nExamples:\n  gritch review\n  gritch review --language typescript')
  .action(async (options: { language: string }) => {
    await reviewCommand(options.language);
  });

program
  .command('changelog <from> <to>')
  .description('Generate a changelog between two git refs or tags')
  .option('--overwrite', 'Overwrite an existing CHANGELOG.md instead of refusing', false)
  .addHelpText('after', '\nBehavior:\n  Writes CHANGELOG.md at the resolved repository root.\n  Refuses to overwrite an existing file unless --overwrite is supplied.\n\nExample:\n  gritch changelog <from-ref> <to-ref> --overwrite')
  .action(async (from: string, to: string, options: { overwrite?: boolean }) => {
    await changelogCommand(from, to, { overwrite: options.overwrite === true });
  });

program
  .command('explain <hash>')
  .description('Explain what a commit did in plain English')
  .addHelpText('after', '\nArguments:\n  hash  Commit revision to explain (for example HEAD or a commit SHA)\n\nExample:\n  gritch explain HEAD')
  .action(async (hash: string) => {
    await explainCommand(hash);
  });

program
  .command('inspect [rootPath]')
  .description('Inspect a repository and print detected technologies')
  .addHelpText('after', '\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch inspect .')
  .action(async (rootPath: string | undefined) => {
    await inspectCommand(rootPath);
  });

program
  .command('context [rootPath]')
  .description('Show deterministic repository engineering context')
  .addHelpText('after', '\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch context .')
  .action(async (rootPath: string | undefined) => {
    await contextCommand(rootPath);
  });

program
  .command('architecture [rootPath]')
  .description('Show detected repository architecture')
  .addHelpText('after', '\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch architecture .')
  .action(async (rootPath: string | undefined) => {
    await architectureCommand(rootPath);
  });

program
  .command('dependencies [rootPath]')
  .description('Show repository dependencies')
  .addHelpText('after', '\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch dependencies .')
  .action(async (rootPath: string | undefined) => {
    await dependenciesCommand(rootPath);
  });

program
  .command('stats [rootPath]')
  .description('Show deterministic repository statistics')
  .addHelpText('after', '\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch stats .')
  .action(async (rootPath: string | undefined) => {
    await statsCommand(rootPath);
  });

program
  .command('doctor [rootPath]')
  .description('Show deterministic repository health and detected tooling')
  .addHelpText('after', '\nBehavior:\n  Reports repository asset completeness and detected tooling, not operational health.\n\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch doctor .')
  .action(async (rootPath: string | undefined) => {
    await doctorCommand(rootPath);
  });

program
  .command('tree [rootPath]')
  .description('Show the deterministic repository file tree')
  .addHelpText('after', '\nBehavior:\n  Applies repository exclusions and prints at most three directory levels.\n\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch tree .')
  .action((rootPath: string | undefined) => {
    treeCommand(rootPath);
  });

program
  .command('history [rootPath]')
  .description('Show recent repository commit history')
  .addHelpText('after', '\nBehavior:\n  Lists the ten most recent commits.\n\nArguments:\n  rootPath  Repository or nested directory to inspect (default: current directory)\n\nExample:\n  gritch history .')
  .action(async (rootPath: string | undefined) => {
    await historyCommand(rootPath);
  });

void program.parseAsync(process.argv).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});


if (process.argv.slice(2).length === 0) {
  if (process.env.GRITCH_QUIET === '1') {
  } else {
  // Welcome banner (when running without a subcommand)
  console.log('');
  console.log(chalk.bold.cyan(`⚡ gritch v${cliVersion}`));
  console.log(chalk.dim('AI-powered Git assistant CLI — provider-agnostic AI for Git'));
  console.log('');

  console.log(chalk.bold.white('Commands:'));
  console.log(`  ${chalk.green('commit')} — ${chalk.dim('Generate an AI commit message from staged changes')}`);
  console.log(`  ${chalk.green('review')} — ${chalk.dim('Review staged changes before pushing')}`);
  console.log(`  ${chalk.green('changelog <from> <to>')} — ${chalk.dim('Generate a changelog between two refs')}`);
  console.log(`  ${chalk.green('explain <hash>')} — ${chalk.dim('Explain what a commit did in plain English')}`);
  console.log(`  ${chalk.green('inspect [rootPath]')} — ${chalk.dim('Inspect a repository and print detected technologies')}`);
  console.log(`  ${chalk.green('context [rootPath]')} — ${chalk.dim('Show deterministic repository engineering context')}`);
  console.log(`  ${chalk.green('architecture [rootPath]')} — ${chalk.dim('Show detected repository architecture')}`);
  console.log(`  ${chalk.green('dependencies [rootPath]')} — ${chalk.dim('Show repository dependencies')}`);
  console.log(`  ${chalk.green('stats [rootPath]')} — ${chalk.dim('Show deterministic repository statistics')}`);
  console.log(`  ${chalk.green('doctor [rootPath]')} — ${chalk.dim('Show deterministic repository health and detected tooling')}`);
  console.log(`  ${chalk.green('tree [rootPath]')} — ${chalk.dim('Show the deterministic repository file tree')}`);
  console.log(`  ${chalk.green('history [rootPath]')} — ${chalk.dim('Show recent repository commit history')}`);

  console.log('');
  console.log(chalk.dim('Run gritch --help for more info'));
}
}
