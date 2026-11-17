import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECTIONS, rec, type CaseResult } from './record.js';
import { routes } from './routes.js';

export interface RunInfo {
  startedAt: Date;
  totalMs: number;
  aborted: string | null;
  sourceDb: string;
  e2eDb: string;
  cacheCopied: number;
  used: Record<string, number>;
  budget: Record<string, number>;
  mode: string;
  http: Record<string, number>;
  newCache: Record<string, number>;
  quotaBefore: Record<string, number>;
  quotaAfter: Record<string, number>;
  logDir: string;
}

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const mark = (pass: boolean) => (pass ? 'pass' : '**FAIL**');

function routeTable(): string[] {
  const lines = ['| Route | Cases | Pass/fail | Notes |', '| --- | --- | --- | --- |'];
  for (const r of routes()) {
    const cases = rec.results.filter((c) => c.route === r.key);
    const calls = rec.called.get(r.key) ?? 0;
    const failed = cases.filter((c) => !c.ok);
    const pass = cases.length > 0 && failed.length === 0;
    const notes = failed.length
      ? failed.map((c) => `${c.name}: ${c.error ?? ''}`).join('; ')
      : cases.length
        ? `${calls} requests`
        : calls
          ? `exercised ${calls} times inside other cases, no case of its own`
          : 'not covered';
    lines.push(`| \`${r.key}\` | ${cases.length}: ${cell(cases.map((c) => c.name).join('; '))} | ${mark(pass)} | ${cell(notes)} |`);
  }
  return lines;
}

function sectionTable(results: CaseResult[]): string[] {
  const lines = ['| Case | Route | Result | Notes |', '| --- | --- | --- | --- |'];
  for (const c of results) lines.push(`| ${cell(c.name)} | ${c.route ? `\`${c.route}\`` : '-'} | ${mark(c.ok)} | ${cell(c.error ?? `${c.ms} ms`)} |`);
  return lines;
}

export function writeReport(info: RunInfo, file = join(process.cwd(), 'docs', 'E2E-REPORT.md')): string {
  const total = rec.results.length;
  const failed = rec.results.filter((c) => !c.ok).length;
  const out: string[] = [
    '# Tavira backend · end-to-end report',
    '',
    `Run on ${info.startedAt.toISOString()} with \`npm run e2e${info.mode === 'replay' ? '' : info.mode === 'live' ? ' -- --live' : info.mode === 'record-live' ? ' -- --live --record' : ' -- --synthetic --record'}\` (mode \`${info.mode}\`), against a real API process, the fake AI service and MongoDB database \`${info.e2eDb}\` (copied ${info.cacheCopied ? 'provider cache and quota' : 'quota'} from \`${info.sourceDb}\`). ${info.mode === 'replay' ? 'Provider answers came from `src/scripts/e2e/fixtures/`.' : ''} Provider HTTP requests: ${JSON.stringify(info.http)}.`,
    '',
    `**Result: ${failed === 0 && !info.aborted ? 'all cases pass' : `${failed} of ${total} cases fail`}** · ${total} cases · total time ${(info.totalMs / 1000).toFixed(1)} s${info.aborted ? ` · **aborted: ${info.aborted}**` : ''}`,
    '',
    '## Routes',
    '',
    'One row per route in `docs/API.md`. Access sweeps (401, 403, 404) count towards each route.',
    '',
    ...routeTable(),
  ];
  for (const section of SECTIONS) {
    const results = rec.results.filter((c) => c.section === section);
    if (!results.length) continue;
    out.push('', `## ${section}`, '', ...sectionTable(results));
  }
  out.push(
    '',
    '## Live API calls',
    '',
    '| Provider | Used | Budget | Tavira quota before | Tavira quota after |',
    '| --- | --- | --- | --- | --- |',
    ...Object.keys(info.budget).map((p) => `| ${p} | ${info.used[p] ?? 0} | ${info.budget[p]} | ${info.quotaBefore[p] ?? 0} | ${info.quotaAfter[p] ?? 0} |`),
    '',
    `${info.cacheCopied} live cache entries were copied in. New cache entries written during the run (live fetches, including free providers): ${Object.entries(info.newCache).map(([p, n]) => `${p} ${n}`).join(', ') || 'none'}.`,
    '',
    '## Needs a decision',
    '',
    ...(rec.decisions.length || rec.observations.length ? [...rec.decisions, ...rec.observations].map((d) => `- ${d}`) : ['- Nothing.']),
    '',
    `Logs from the API, fake AI and seed are in \`${info.logDir}\` (not committed).`,
    '',
  );
  writeFileSync(file, out.join('\n'));
  return file;
}
