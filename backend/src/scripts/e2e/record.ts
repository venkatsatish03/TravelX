export const SECTIONS = [
  'Health and auth',
  'Accounts and onboarding',
  'Flow 1 · Plan',
  'Flow 1b · Voice to trip',
  'Flow 1c · Change the journey',
  'Flow 1d · Auto-heal',
  'Flow 2 · Book',
  'Flow 2b · Book journey stages',
  'Flow 3 · Family',
  'Flow 4 · Check-ins, SOS and messages',
  'Flow 5 · Community',
  'Agent tools',
  'Sockets',
  'Access sweeps',
  'Requirements',
] as const;

export type Section = (typeof SECTIONS)[number];

export interface CaseResult {
  section: Section;
  name: string;
  route: string | null;
  ok: boolean;
  error?: string;
  ms: number;
}

export class AssertionFailed extends Error {}

export class BudgetExceeded extends Error {}

export function ok(condition: unknown, message: string): asserts condition {
  if (!condition) throw new AssertionFailed(message);
}

export function eq<T>(actual: T, expected: T, what: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new AssertionFailed(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

type Guard = () => Promise<void>;

class Recorder {
  readonly results: CaseResult[] = [];
  readonly decisions: string[] = [];
  readonly observations: string[] = [];
  readonly called = new Map<string, number>();
  private guard: Guard = async () => {};

  setGuard(guard: Guard): void {
    this.guard = guard;
  }

  touch(route: string): void {
    this.called.set(route, (this.called.get(route) ?? 0) + 1);
  }

  async case(section: Section, name: string, route: string | null, fn: () => Promise<void>): Promise<boolean> {
    const started = Date.now();
    let result: CaseResult;
    try {
      await fn();
      result = { section, name, route, ok: true, ms: Date.now() - started };
    } catch (err) {
      if (err instanceof BudgetExceeded) throw err;
      const message = err instanceof Error ? err.message : String(err);
      result = { section, name, route, ok: false, error: message.slice(0, 400), ms: Date.now() - started };
    }
    this.results.push(result);
    process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'}  [${section}] ${name}${result.ok ? '' : ` -> ${result.error}`}\n`);
    await this.guard();
    return result.ok;
  }

  decide(text: string): void {
    if (!this.decisions.includes(text)) this.decisions.push(text);
  }

  observe(text: string): void {
    if (!this.observations.includes(text)) this.observations.push(text);
  }
}

export const rec = new Recorder();
