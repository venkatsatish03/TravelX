// After `tsc`, the shared contracts from backend/src/shared/contracts are compiled into
// dist/backend/src/shared/contracts. They are written for zod 4, while this service uses zod 3.
// Node resolves `zod` from the nearest node_modules, so link dist/backend/node_modules/zod to the
// backend's zod 4. Only the compiled contracts see it; the rest of dist keeps using zod 3.
// Needs `npm ci` in backend/ first.
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const agentsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(agentsDir, '../backend/node_modules/zod');
const link = resolve(agentsDir, 'dist/backend/node_modules/zod');

if (!existsSync(target)) {
  console.error(`Missing ${target}. Run npm ci in backend/ before building agents/.`);
  process.exit(1);
}
mkdirSync(dirname(link), { recursive: true });
rmSync(link, { recursive: true, force: true });
try {
  if (process.platform === 'win32') {
    symlinkSync(target, link, 'junction');
  } else {
    symlinkSync(relative(dirname(link), target), link, 'dir');
  }
  console.log(`Linked ${relative(agentsDir, link)} -> ${relative(agentsDir, target)}`);
} catch (err) {
  cpSync(target, link, { recursive: true });
  console.log(`Copied ${relative(agentsDir, target)} -> ${relative(agentsDir, link)}`);
}
