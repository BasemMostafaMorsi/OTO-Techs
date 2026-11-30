const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
// Require an explicit scope before invoking the report-producing wrapper.
if (!args.length || !(args[0].startsWith('tests/') || args[0].startsWith('tests\\') ||
    args[0] === '--last-failed' ||
    ((args[0] === '-g' || args[0] === '--grep') && args[1] && !args[1].startsWith('-')))) {
  console.error('Usage: npm run test:local -- tests/<module-or-file> [--workers=1] | --grep <pattern> | --last-failed');
  process.exit(1);
}
const result = spawnSync(process.execPath, [
  require.resolve('./run-playwright-with-allure.cjs'),
  '--config=playwright.local.config.ts', ...args,
], { stdio: 'inherit', env: process.env, windowsHide: true });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
