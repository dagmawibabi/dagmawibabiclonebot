import fs from 'node:fs';
import path from 'node:path';
import { readEnv } from './env.mjs';

// Handlers run in a V8 isolate with no environment variables, so the .env values are baked
// into tgcloud/lib/secrets.js (gitignored) before each push. Every value is optional: they are
// only the fallback under what users and admins set in chat with /settings.
const env = readEnv();

const settings = {
  SCHOLARXIV_API_KEY: env.SCHOLARXIV_API_KEY || '',
  CLONE_MODEL: env.CLONE_MODEL || '',
  SYSTEM_PROMPT: env.SYSTEM_PROMPT || '',
  TEMPERATURE: env.TEMPERATURE || '',
  MAX_TOKENS: env.MAX_TOKENS || '',
  REASONING_EFFORT: env.REASONING_EFFORT || '',
  ADMIN_CODE: env.ADMIN_CODE || '',
};

const unset = Object.entries(settings).filter(([, v]) => !v).map(([k]) => k);
if (unset.length) console.log(`Not set in .env (configure in chat with /settings instead): ${unset.join(', ')}`);

const lines = Object.entries(settings).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};`);
const target = path.resolve(process.cwd(), 'tgcloud', 'lib', 'secrets.js');
fs.writeFileSync(target, `// Generated from .env by scripts/write-secrets.mjs. Do not commit.\n${lines.join('\n')}\n`);
console.log(`Wrote tgcloud/lib/secrets.js (model ${settings.CLONE_MODEL || 'set in chat'})`);
