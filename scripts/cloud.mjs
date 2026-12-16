import { spawn } from 'node:child_process';
import { readEnv } from './env.mjs';

// Runs `tgcloud <args>` with the CLI token from .env (TGCLOUD), so no interactive login is needed.
const env = readEnv();
if (!env.TGCLOUD) {
  console.error('TGCLOUD is missing from .env');
  process.exit(1);
}

const args = process.argv.slice(2);
const child = spawn('npx', ['tgcloud', ...args], {
  env: { ...process.env, TGCLOUD_TOKEN: env.TGCLOUD },
  stdio: 'inherit',
  shell: true,
});
child.on('exit', (code) => process.exit(code ?? 1));
