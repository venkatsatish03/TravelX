import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findings, secrets } from '../http.js';
import { LOG_DIR } from '../procs.js';
import { FIXTURES_DIR, required } from '../env.js';
import { eq, ok, rec } from '../record.js';
import type { World } from '../world.js';

const S = 'Requirements' as const;

function list(items: { where: string; problem: string }[]): string {
  return items.slice(0, 5).map((f) => `${f.where}: ${f.problem}`).join('; ');
}

export async function requirementsSuite(w: World, used: Record<string, number>, budget: Record<string, number>, http: Record<string, number> = {}): Promise<void> {
  await rec.case(S, `every response uses the success or failure envelope (${findings.responses} responses)`, null, async () => {
    ok(findings.envelope.length === 0, `${findings.envelope.length} problems: ${list(findings.envelope)}`);
  });

  await rec.case(S, `money is whole rupees everywhere (${findings.moneyValues} amounts checked)`, null, async () => {
    ok(findings.moneyValues > 0, 'some amounts were checked');
    ok(findings.money.length === 0, `${findings.money.length} non-integer amounts: ${list(findings.money)}`);
  });

  await rec.case(S, "no PNRs to family, friends or strangers; travellers' phones only in the circle list and offline bundle; no circle member sees another member's phone", null, async () => {
    ok(findings.leaks.length === 0, `${findings.leaks.length} leaks: ${list(findings.leaks)}`);
  });

  await rec.case(S, `no password, hash, email, age or preferences outside the user's own /v1/me and auth responses (${findings.privacyChecked} responses)`, null, async () => {
    ok(findings.privacyChecked > 0, 'responses were checked');
    ok(findings.privacy.length === 0, `${findings.privacy.length} problems: ${list(findings.privacy)}`);
  });

  await rec.case(S, 'passwords are stored only as salted scrypt hashes, and the API log never carries a password, hash or email', null, async () => {
    const users = await w.db.collection('users').find({ passwordHash: { $exists: true } }).toArray();
    ok(users.length >= 4, 'accounts with passwords exist');
    for (const u of users) ok(/^scrypt\$16384\$8\$1\$[^$]{24}\$[^$]{88}$/.test(String(u['passwordHash'])), `user ${String(u['_id'])} has a hash in the expected form`);
    ok(new Set(users.map((u) => u['passwordHash'])).size === users.length, 'every hash is distinct (salted)');
    const log = readFileSync(join(LOG_DIR, 'api.log'), 'utf8');
    for (const password of secrets.passwords) ok(!log.includes(password), 'no password in the API log');
    ok(!/scrypt\$\d+\$/.test(log) && !log.includes('passwordHash'), 'no hash in the API log');
    for (const email of secrets.emailsById.values()) ok(!log.includes(email), `no email in the API log (${email.split('@')[0]})`);
  });

  await rec.case(S, `no invented travel data: every train, flight and stay leg traces to a tool result (${w.traceability.checked} legs)`, null, async () => {
    ok(w.traceability.checked > 0, 'legs were checked');
    eq(w.traceability.unmatched, [], 'untraceable legs');
  });

  await rec.case(S, 'no booking is confirmed without a user-entered reference', null, async () => {
    const rows = await w.db.collection('bookings').find().toArray();
    ok(rows.length > 0, 'bookings exist');
    for (const b of rows) {
      if (b['status'] === 'confirmed') ok(typeof b['reference'] === 'string' && b['reference'].length >= 4, `booking ${String(b['_id'])} confirmed without a reference`);
      else ok(b['reference'] === null || b['reference'] === undefined, `booking ${String(b['_id'])} has a reference while ${String(b['status'])}`);
    }
  });

  await rec.case(S, 'SMS is never claimed as sent without Twilio', null, async () => {
    const sent = await w.db.collection('notifications').countDocuments({ status: 'sent' });
    eq(sent, 0, 'notifications marked sent');
  });

  await rec.case(S, 'live API calls stay within budget', null, async () => {
    for (const [provider, limit] of Object.entries(budget)) ok((used[provider] ?? 0) <= limit, `${provider} used ${used[provider] ?? 0} of ${limit}`);
  });

  await rec.case(S, 'the provider fixtures hold no API keys and no contact email', null, async () => {
    const keys = ['SERPAPI_KEY', 'RAILRADAR_API_KEY', 'OSM_CONTACT_EMAIL'].map((name) => [name, required(name)] as const);
    const files = existsSync(FIXTURES_DIR) ? readdirSync(FIXTURES_DIR, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()) : [];
    ok(files.length > 0, 'fixtures exist');
    for (const file of files) {
      const text = readFileSync(join(file.parentPath, file.name), 'utf8');
      for (const [name, value] of keys) ok(!text.includes(value), `${file.name} contains ${name}`);
    }
  });

  if (w.mode === 'replay') {
    await rec.case(S, 'replay makes no provider HTTP requests at all (Nominatim, OSRM, RailRadar, SerpApi)', null, async () => {
      eq(http, {}, 'provider HTTP requests');
    });
  }
}
