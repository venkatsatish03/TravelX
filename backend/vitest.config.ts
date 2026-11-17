import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

const root = import.meta.dirname;

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(path);
    return entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

const emptyTestFiles = testFiles(join(root, 'src'))
  .filter((path) => readFileSync(path, 'utf8').trim() === '')
  .map((path) => relative(root, path));

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: [...configDefaults.exclude, ...emptyTestFiles],
    passWithNoTests: true,
    env: {
      NODE_ENV: 'test',
      MONGODB_URL: 'mongodb://127.0.0.1:1/tavira-test',
      JWT_SECRET: 'test-secret-0123456789',
      AI_SERVICE_URL: '',
      AI_TOOL_SECRET: '',
      REDIS_URL: '',
      DEMO_LOGIN: 'true',
      DEMO_SAFE: 'false',
      OSM_CONTACT_EMAIL: 'tests@tavira.invalid',
      SERPAPI_KEY: 'test-serpapi-key',
      RAILRADAR_API_KEY: 'test-railradar-key',
      RAILRADAR_PLAN: 'free',
      PROVIDER_MONTHLY_LIMITS: 'serpapi=240,railradar=95',
    },
  },
});
