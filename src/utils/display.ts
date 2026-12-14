import chalk from 'chalk';
import ora from 'ora';
import type { ReviewIssue } from '../types/index';

export const spinner = ora({
  isSilent: process.argv.includes('--quiet'),
  isEnabled:
    !process.argv.includes('--quiet') &&
    Boolean(process.stdin.isTTY) &&
    process.env.TERM !== 'dumb',
});

export function printSuccess(message: string): void {
  if (process.env.GRITCH_QUIET === '1') return;
  console.log(chalk.green(`✔ ${message}`));
}

export function printError(message: string): void {
  // Errors go to stderr so automation can distinguish failures from normal output.
  if (process.env.GRITCH_QUIET === '1') {
    process.stderr.write(`${message}\n`);
    return;
  }
  process.stderr.write(chalk.red(`✖ ${message}\n`));
}

/**
 * Reports a command failure to stderr and marks the process as failed.
 * Use this for errors that should produce a nonzero CLI exit code.
 */
export function commandFailure(message: string): void {
  printError(message);
  process.exitCode = 1;
}

export function printWarning(message: string): void {
  if (process.env.GRITCH_QUIET === '1') return;
  console.log(chalk.yellow(`⚠ ${message}`));
}

export function printInfo(message: string): void {
  if (process.env.GRITCH_QUIET === '1') return;
  console.log(chalk.blue(`ℹ ${message}`));
}

export function printDivider(): void {
  if (process.env.GRITCH_QUIET === '1') return;
  console.log(chalk.dim('-'.repeat(50)));
}

export function printHeader(title: string): void {
  if (process.env.GRITCH_QUIET === '1') return;
  console.log('');
  console.log(chalk.bold.cyan(title));
  printDivider();
}

export function printReviewIssue(issue: ReviewIssue): void {
  const severityColor =
    issue.severity === 'critical'
      ? chalk.red
      : issue.severity === 'warning'
        ? chalk.yellow
        : chalk.blue;

  const lineText =
    issue.line !== undefined
      ? `:${issue.line}${issue.endLine !== undefined ? `-${issue.endLine}` : ''}`
      : '';
  console.log(
    `${severityColor(issue.severity)} ${chalk.dim(`(${issue.category})`)} ${chalk.bold(issue.file)}${chalk.dim(lineText)}\n${issue.description}`,
  );
  console.log(chalk.dim(`Evidence: ${issue.evidence}`));
  console.log(chalk.dim(`Confidence: ${issue.confidence}`));
  console.log(chalk.dim(`${'→ Fix:'} ${issue.suggestion}`));
}
