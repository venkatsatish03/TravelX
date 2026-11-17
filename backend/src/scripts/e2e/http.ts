import { errorStatus } from '../../shared/contracts/errors.js';
import { BASE_URL } from './env.js';
import { rec } from './record.js';
import { routeFor } from './routes.js';

export interface Actor {
  key: string;
  name: string;
  phone: string;
  id: string;
  token: string;
}

export interface Res {
  status: number;
  body: any;
  data: any;
  code: string | null;
  headers: Headers;
  raw: string;
}

export interface CallOptions {
  as?: Actor | null;
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface Finding {
  where: string;
  problem: string;
}

export const MONEY_KEYS = new Set(['amount', 'total', 'perPersonTotal', 'groupTotal', 'planned', 'actual', 'budgetPerPerson']);
export const PHONE_TEXT = /(?<![\dA-Za-z])\+?\d(?:[\s-]?\d){9,12}(?![\dA-Za-z])/;

export const findings = {
  responses: 0,
  envelope: [] as Finding[],
  money: [] as Finding[],
  leaks: [] as Finding[],
  privacy: [] as Finding[],
  privacyChecked: 0,
  moneyValues: 0,
};

export const secrets = {
  pnrs: new Set<string>(),
  ownerId: '',
  ownerPhone: '',
  circlePhones: new Map<string, string>(),
  passwords: new Set<string>(),
  emailsById: new Map<string, string>(),
};

export const SELF_ROUTES = new Set([
  'POST /v1/auth/signup',
  'POST /v1/auth/login',
  'GET /v1/me',
  'GET /v1/me/preferences',
  'PATCH /v1/me/preferences',
  'PUT /v1/me/preferences',
  'POST /v1/me/onboarding/complete',
]);

const PRIVATE_KEYS = /"(age|travellerAge|preferences|passwordHash|onboardingCompletedAt)"\s*:/;
const HASH_TEXT = /scrypt\$\d+\$/;

const SUCCESS_KEYS = ['createdAt', 'data', 'requestId', 'schemaVersion', 'status', 'warnings'];

function checkEnvelope(where: string, res: Res): void {
  const b = res.body;
  const bad = (problem: string): void => void findings.envelope.push({ where, problem });
  if (res.status === 304) {
    if (res.raw.length) bad('304 with a body');
    return;
  }
  if (typeof b !== 'object' || b === null) return bad('body is not a JSON object');
  if (typeof b.requestId !== 'string' || !b.requestId) bad('requestId missing');
  if (res.headers.get('x-correlation-id') !== b.requestId) bad('x-correlation-id header does not match requestId');
  if (res.status < 400) {
    if (b.status !== 'success') bad(`status is ${b.status}`);
    const keys = Object.keys(b).sort();
    if (JSON.stringify(keys) !== JSON.stringify(SUCCESS_KEYS)) bad(`success keys are ${keys.join(',')}`);
    if (!Array.isArray(b.warnings)) bad('warnings is not an array');
    if (b.schemaVersion !== '1.0') bad('schemaVersion is not 1.0');
    if (typeof b.createdAt !== 'string' || Number.isNaN(Date.parse(b.createdAt))) bad('createdAt is not an ISO time');
    return;
  }
  if (b.status !== 'failed') bad(`failure status is ${b.status}`);
  if (typeof b.message !== 'string') bad('failure has no message');
  if (!('details' in b)) bad('failure has no details');
  const expected = (errorStatus as Record<string, number>)[b.code];
  if (expected === undefined) bad(`unknown error code ${b.code}`);
  else if (expected !== res.status) bad(`code ${b.code} sent with HTTP ${res.status}, expected ${expected}`);
}

function walkMoney(where: string, value: unknown, path: string): void {
  if (Array.isArray(value)) return value.forEach((v, i) => walkMoney(where, v, `${path}[${i}]`));
  if (typeof value !== 'object' || value === null) return;
  for (const [key, inner] of Object.entries(value)) {
    if (MONEY_KEYS.has(key) && (typeof inner === 'number' || typeof inner === 'string')) {
      findings.moneyValues += 1;
      if (typeof inner !== 'number' || !Number.isInteger(inner)) findings.money.push({ where, problem: `${path}.${key} = ${JSON.stringify(inner)}` });
    }
    walkMoney(where, inner, `${path}.${key}`);
  }
}

export const CONTACT_ROUTES = new Set(['GET /v1/trips/:id/circle', 'GET /v1/trips/:id/offline-bundle']);

export function leakProblems(text: string, opts: { community?: boolean; names?: string[]; homeTerms?: string[]; travellerPhoneAllowed?: boolean } = {}): string[] {
  const problems: string[] = [];
  for (const pnr of secrets.pnrs) if (text.includes(pnr)) problems.push(`PNR ${pnr}`);
  if (!opts.travellerPhoneAllowed && secrets.ownerPhone && text.includes(secrets.ownerPhone)) problems.push('traveller phone');
  if (opts.community) {
    const phone = PHONE_TEXT.exec(text);
    if (phone) problems.push(`phone-like text ${phone[0]}`);
    for (const name of opts.names ?? []) if (new RegExp(`\\b${name}\\b`, 'i').test(text)) problems.push(`name ${name}`);
    for (const term of opts.homeTerms ?? []) if (text.toLowerCase().includes(term.toLowerCase())) problems.push(`home area ${term}`);
  }
  return problems;
}

function scanLeaks(where: string, res: Res, actor: Actor | null | undefined, path: string, route: string | null): void {
  if (!actor || actor.id === secrets.ownerId || path.startsWith('/internal')) return;
  const travellerPhoneAllowed = res.status < 400 && route !== null && CONTACT_ROUTES.has(route);
  for (const problem of leakProblems(res.raw, { travellerPhoneAllowed })) findings.leaks.push({ where: `${where} as ${actor.name}`, problem });
  for (const [member, phone] of secrets.circlePhones) {
    if (member !== actor.key && res.raw.includes(phone)) findings.leaks.push({ where: `${where} as ${actor.name}`, problem: `circle member ${member}'s phone` });
  }
}

function scanPrivate(where: string, res: Res, actor: Actor | null | undefined, path: string, route: string | null): void {
  findings.privacyChecked += 1;
  const bad = (problem: string): void => void findings.privacy.push({ where: `${where}${actor ? ` as ${actor.name}` : ''}`, problem });
  for (const password of secrets.passwords) if (password && res.raw.includes(password)) bad('a password');
  if (HASH_TEXT.test(res.raw) || res.raw.includes('passwordHash')) bad('a password hash');
  if (path.startsWith('/internal')) return;
  const self = route !== null && SELF_ROUTES.has(route);
  for (const [userId, email] of secrets.emailsById) {
    if (!res.raw.includes(email)) continue;
    if (!self) bad(`email of ${userId}`);
    else if (actor && actor.id !== userId) bad(`another user's email (${userId})`);
  }
  const key = PRIVATE_KEYS.exec(res.raw);
  if (key && !self) bad(`private field ${key[1]}`);
}

export async function call(method: string, path: string, opts: CallOptions = {}): Promise<Res> {
  const headers: Record<string, string> = { ...opts.headers };
  const token = opts.token ?? opts.as?.token;
  if (token) headers['authorization'] = `Bearer ${token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${BASE_URL}${path}`, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
  const raw = await response.text();
  let body: any = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = raw;
  }
  const res: Res = { status: response.status, body, data: body?.data, code: typeof body?.code === 'string' ? body.code : null, headers: response.headers, raw };
  const route = routeFor(method, path);
  const where = `${method} ${route?.split(' ')[1] ?? path}`;
  if (route) rec.touch(route);
  findings.responses += 1;
  checkEnvelope(where, res);
  walkMoney(where, body?.data, 'data');
  scanLeaks(where, res, opts.as, path, route);
  scanPrivate(where, res, opts.as, path, route);
  return res;
}

export const get = (path: string, opts?: CallOptions) => call('GET', path, opts);
export const post = (path: string, opts?: CallOptions) => call('POST', path, opts);
export const put = (path: string, opts?: CallOptions) => call('PUT', path, opts);
export const patch = (path: string, opts?: CallOptions) => call('PATCH', path, opts);
export const del = (path: string, opts?: CallOptions) => call('DELETE', path, opts);

export function expectStatus(res: Res, status: number, code?: string): void {
  if (res.status !== status || (code !== undefined && res.code !== code)) {
    throw new Error(`expected ${status}${code ? ` ${code}` : ''}, got ${res.status} ${res.code ?? ''} ${typeof res.body?.message === 'string' ? res.body.message : ''}`.trim());
  }
}
