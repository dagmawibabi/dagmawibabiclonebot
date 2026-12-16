import fs from 'node:fs';
import path from 'node:path';
import { readEnv } from './env.mjs';

// Handlers run in a V8 isolate with no environment variables, so the settings
// are baked into tgcloud/lib/secrets.js (gitignored) before each push.
const env = readEnv();

const settings = {
  SCHOLARXIV_API_KEY: env.SCHOLARXIV_API_KEY || '',
  CLONE_MODEL: env.CLONE_MODEL || '',
  SYSTEM_PROMPT: env.SYSTEM_PROMPT || '',
  TEMPERATURE: Number(env.TEMPERATURE || 0.7),
  MAX_TOKENS: Number(env.MAX_TOKENS || 2048),
  REASONING_EFFORT: env.REASONING_EFFORT || '',
  ADMIN_CODE: env.ADMIN_CODE || '',
};

if (!settings.SCHOLARXIV_API_KEY) console.warn('Warning: SCHOLARXIV_API_KEY is empty in .env; the bot will answer that it is not configured.');
if (!settings.CLONE_MODEL) {
  console.error('CLONE_MODEL is missing from .env');
  process.exit(1);
}

const lines = Object.entries(settings).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};`);
const target = path.resolve(process.cwd(), 'tgcloud', 'lib', 'secrets.js');
fs.writeFileSync(target, `// Generated from .env by scripts/write-secrets.mjs. Do not commit.\n${lines.join('\n')}\n`);
console.log(`Wrote tgcloud/lib/secrets.js (model ${settings.CLONE_MODEL})`);
