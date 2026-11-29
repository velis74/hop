/**
 * Runs the project's linters and type checks. Without arguments it only reports; with `--fix`, eslint and
 * markdownlint also rewrite what they can fix. Every step runs, and the exit code is non-zero if any step fails.
 *
 *   npm run lint              report only
 *   npm run lint -- --fix     report and fix
 */
import { spawnSync } from 'node:child_process';

const fix = process.argv.includes('--fix') || process.env.npm_config_fix === 'true';
const fixArg = fix ? ['--fix'] : [];

const steps = [
  ['eslint', ...fixArg, 'eslint.config.js', 'vitest.config.ts', 'capacitor.config.ts', 'scripts', 'docs/.vitepress/config.ts', 'app', 'e2e'],
  ['markdownlint-cli2', ...fixArg, '**/*.md'],
  ['tsc', '-p', 'tsconfig.json'],
  ['tsc', '-p', 'docs/.vitepress/tsconfig.json'],
  ['vue-tsc', '-p', 'app/tsconfig.json'],
  ['tsc', '-p', 'e2e/tsconfig.json'],
];

let failed = false;
for (const [command, ...args] of steps) {
  const { status } = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
