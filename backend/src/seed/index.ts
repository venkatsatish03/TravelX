import { config } from '../shared/config.js';
import { Password } from '../shared/contracts/auth.js';
import type { Preferences } from '../shared/contracts/preferences.js';
import type { TripDraft } from '../shared/contracts/trip.js';
import { AgentExecution, JourneyVersion, Trip, TripVersion, User, UserPreferences } from '../shared/models.js';
import { hashPassword } from '../modules/auth/password.js';
import { connectMongoDB, disconnectMongoDB } from '../shared/mongoose.js';
import { createTrip } from '../modules/trips/trips.service.js';
import { demoDates } from './demo-dates.js';
import { now as clockNow } from '../shared/clock.js';

const DEMO_USERS = [
  { name: 'Aarav', phone: '+919900000001', email: 'aarav@tavira.demo', age: 26 },
  { name: 'Ravi', phone: '+919900000002', email: 'ravi@tavira.demo', age: 27 },
  { name: 'Kiran', phone: '+919900000003', email: 'kiran@tavira.demo', age: 25 },
  { name: 'Priya', phone: '+919900000004', email: 'priya@tavira.demo', age: 54 },
] as const;

const AARAV_PREFERENCES: Required<Preferences> = {
  interests: ['heritage', 'food', 'mountains'],
  transport: { preferred: ['train', 'flight'], avoid: ['bus'] },
  trainClass: '3A',
  budgetStyle: 'mid',
  pace: 'BALANCED',
  travelsWith: ['solo', 'friends'],
  diet: 'veg',
  stay: ['budget_hotel', 'homestay'],
  homeCity: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
};

function demoPassword(): string {
  const raw = process.env['SEED_DEMO_PASSWORD']?.trim();
  if (!raw) throw new Error('SEED_DEMO_PASSWORD must be set to seed the demo users');
  const parsed = Password.safeParse(raw);
  if (!parsed.success) throw new Error('SEED_DEMO_PASSWORD must be 8-72 characters with at least one letter and one digit');
  return parsed.data;
}

const DEMO_SLUGS = ['chennai', 'araku'] as const;

interface DemoTrip {
  slug: (typeof DEMO_SLUGS)[number];
  ownerPhone: string;
  memberPhones: string[];
  draft: TripDraft;
}

function demoTrips(): DemoTrip[] {
  const dates = demoDates();
  return [
  {
    slug: 'chennai',
    ownerPhone: '+919900000001',
    memberPhones: [],
    draft: {
      origin: 'Nizampet, Hyderabad',
      destination: 'Chennai',
      ...dates.chennai,
      deadlineLabel: 'Visa interview',
      travellers: 1,
      budgetPerPerson: null,
      purpose: 'business',
    },
  },
  {
    slug: 'araku',
    ownerPhone: '+919900000001',
    memberPhones: ['+919900000002', '+919900000003', '+919900000004'],
    draft: {
      origin: 'Nizampet, Hyderabad',
      destination: 'Araku Valley',
      ...dates.araku,
      deadline: null,
      deadlineLabel: null,
      travellers: 4,
      budgetPerPerson: 8000,
      purpose: 'leisure',
    },
  },
  ];
}

async function upsertUsers(password: string): Promise<Map<string, string>> {
  const hashes = await Promise.all(DEMO_USERS.map(() => hashPassword(password)));
  await User.bulkWrite(
    DEMO_USERS.map((u, i) => ({
      updateOne: {
        filter: { phone: u.phone },
        update: { $set: { name: u.name, email: u.email, age: u.age, passwordHash: hashes[i], locale: 'en-IN' }, $setOnInsert: { roles: ['traveler'] } },
        upsert: true,
      },
    })),
  );
  const users = await User.find({ phone: { $in: DEMO_USERS.map((u) => u.phone) } }).exec();
  return new Map(users.map((u) => [u.phone, String(u._id)]));
}

async function seedOnboarding(aaravId: string, priyaId: string): Promise<void> {
  await UserPreferences.findOneAndReplace({ userId: aaravId }, { userId: aaravId, source: 'user', ...AARAV_PREFERENCES }, { upsert: true }).exec();
  await User.updateOne({ _id: aaravId, onboardingCompletedAt: null }, { $set: { onboardingCompletedAt: clockNow() } }).exec();
  await UserPreferences.deleteOne({ userId: priyaId }).exec();
  await User.updateOne({ _id: priyaId }, { $set: { onboardingCompletedAt: null } }).exec();
}

async function updateDates(tripId: unknown, draft: TripDraft): Promise<void> {
  const trip = await Trip.findById(tripId).exec();
  if (!trip) return;
  const deadline = draft.deadline ? new Date(draft.deadline) : null;
  trip.startDate = new Date(`${draft.startDate}T00:00:00+05:30`);
  trip.endDate = new Date(`${draft.endDate ?? draft.startDate}T23:59:59+05:30`);
  const critical = trip.criticalEvents[0];
  if (deadline && critical) {
    critical.date = deadline;
    critical.mustArriveBefore = deadline;
  }
  const event = trip.events[0];
  if (deadline && event) event.at = deadline;
  trip.currentVersion = 0;
  trip.currentJourneyVersion = 0;
  await trip.save();
  await Promise.all([TripVersion.deleteMany({ tripId: trip._id }), JourneyVersion.deleteMany({ tripId: trip._id }), AgentExecution.deleteMany({ tripId: trip._id })]);
}

async function seed(): Promise<void> {
  await connectMongoDB(config.MONGODB_URL);
  const password = demoPassword();
  await Promise.all([User.init(), UserPreferences.init(), Trip.init(), TripVersion.init(), JourneyVersion.init(), AgentExecution.init()]);

  const idByPhone = await upsertUsers(password);
  const idFor = (phone: string) => {
    const id = idByPhone.get(phone);
    if (!id) throw new Error(`Demo user ${phone} missing`);
    return id;
  };

  await seedOnboarding(idFor('+919900000001'), idFor('+919900000004'));

  const rows: string[][] = [];
  for (const demo of demoTrips()) {
    const existing = await Trip.findOne({ slug: demo.slug }, { _id: 1 }).exec();
    if (existing) await updateDates(existing._id, demo.draft);
    const id = existing?._id ?? (await createTrip(demo.draft, idFor(demo.ownerPhone), { slug: demo.slug, memberIds: demo.memberPhones.map(idFor) })).id;
    const trip = await Trip.findById(id).exec();
    const deadline = trip?.criticalEvents[0]?.date;
    rows.push([demo.slug, existing ? 'updated' : 'created', trip?.title ?? '', String(trip?.travellers), demo.draft.startDate, demo.draft.endDate ?? '', deadline ? `${demo.draft.deadline}` : '-']);
  }

  process.stdout.write(`Demo users (password from SEED_DEMO_PASSWORD): ${DEMO_USERS.map((u) => `${u.name} ${u.email} ${u.phone}`).join(', ')}\n`);
  process.stdout.write('Onboarding: Aarav complete with every answer set, Priya not started\n');
  process.stdout.write('slug | action | title | travellers | start | end | deadline\n');
  for (const row of rows) process.stdout.write(`${row.join(' | ')}\n`);
  process.stdout.write('Trips have no plans yet. Plans are built live by the planner.\n');
}

seed()
  .then(() => disconnectMongoDB())
  .catch(async (err: unknown) => {
    process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
    await disconnectMongoDB();
    process.exit(1);
  });
