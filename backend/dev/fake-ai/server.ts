import Fastify from 'fastify';
import { AgentRequest, type AgentEvent, type AgentResponse } from '../../src/shared/contracts/agent.js';
import { Journey, MapPoint, type Stage } from '../../src/shared/contracts/journey.js';
import { TripPlans, type CostLine, type Leg, type Plan } from '../../src/shared/contracts/plan.js';
import type { TransportOption } from '../../src/shared/contracts/tools.js';
import { TripEvent } from '../../src/shared/contracts/trip.js';
import { buildJourneyFromTools, CannotPlan, plannedEvents, replanJourneyFromTools, type PlannedEvent, type ReplanChangeInput, type TripHint } from '../../src/testing/journey-builder.js';
import { now } from '../../src/shared/clock.js';

type Tab = Plan['tab'];
type Source = { name: string; retrievedAt: string };

interface TripContext {
  origin: string;
  destination: string | null;
  startDate: string;
  endDate: string;
  deadline: string | null;
  venue: string | null;
  originPoint?: MapPoint;
  destinationPoint?: MapPoint;
}

const PORT = Number(process.env['FAKE_AI_PORT'] ?? 4100);
const AGENT = 'trip_planner_agent';
const SCHEMA_VERSION = '1.0';

const TAB_TEXT: Record<Tab, { tabLabel: string; badge: string; badgeTone: Plan['badgeTone']; why: string }> = {
  recommended: { tabLabel: 'Recommended', badge: 'Best fit', badgeTone: 'ink', why: 'The middle option by price.' },
  budget: { tabLabel: 'Budget', badge: 'Cheapest', badgeTone: 'green', why: 'The cheapest option the tools returned.' },
  comfort: { tabLabel: 'Comfort', badge: 'Fastest', badgeTone: 'coral', why: 'The fastest of the remaining options.' },
};

class Backend {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
      body: JSON.stringify(body),
    });
    const envelope = (await res.json()) as { status: string; data?: T; code?: string; message?: string };
    if (!res.ok || envelope.status !== 'success') throw new Error(`${path} failed: ${envelope.code ?? res.status} ${envelope.message ?? ''}`.trim());
    return envelope.data as T;
  }

  tool<T>(name: string, input: unknown): Promise<T> {
    return this.post<T>(`/internal/tools/${name}`, input);
  }

  async event(event: AgentEvent): Promise<void> {
    await this.post('/internal/agent-events', event);
  }
}

function point(key: 'from' | 'to', value: MapPoint | undefined): Partial<Pick<Leg, 'from' | 'to'>> {
  return value ? { [key]: value } : {};
}

function roadLegs(trip: TripContext, card: TransportOption): { first: Leg; last: Leg } {
  const hub = card.mode === 'flight' ? 'airport' : 'station';
  const arrival = card.toPoint?.name ?? `the arrival ${hub}`;
  const end = trip.venue ?? trip.destination ?? 'your destination';
  const road = (id: string, title: string, subtitle: string): Leg => ({ id, kind: 'road', title, subtitle, state: 'Not booked', amount: null });
  return {
    first: { ...road('first-mile', `To ${card.from}`, `From ${trip.origin}`), ...point('from', trip.originPoint), ...point('to', card.fromPoint) },
    last: { ...road('last-mile', `To ${end}`, `From ${arrival}`), ...point('from', card.toPoint), ...point('to', trip.destinationPoint) },
  };
}

function pickTabs(cards: TransportOption[]): Record<Tab, TransportOption> {
  const byPrice = [...cards].sort((a, b) => a.amount - b.amount || a.durationMin - b.durationMin || a.id.localeCompare(b.id));
  const budget = byPrice[0] as TransportOption;
  const rest = byPrice.slice(1);
  const comfort = [...rest].sort((a, b) => a.durationMin - b.durationMin || a.amount - b.amount)[0] as TransportOption;
  const middle = rest.filter((c) => c !== comfort);
  const recommended = middle[Math.floor((middle.length - 1) / 2)] as TransportOption;
  return { recommended, budget, comfort };
}

function toPlan(trip: TripContext, tripId: string, tab: Tab, card: TransportOption): Plan {
  const { first, last } = roadLegs(trip, card);
  const legs: Leg[] = [
    first,
    {
      id: 'main',
      kind: card.mode === 'bus' ? 'road' : card.mode,
      title: card.name,
      subtitle: `${card.depart} → ${card.arrive} · ${card.travelClass} · ${card.duration}`,
      state: card.valueState === 'quote' ? 'Quote' : 'Estimate',
      amount: card.amount,
      change: { label: 'Change', picker: card.mode },
      ...(card.fromPoint ? { from: card.fromPoint } : {}),
      ...(card.toPoint ? { to: card.toPoint } : {}),
    },
    last,
  ];
  const costs: CostLine[] = [{ label: card.name, tag: card.tag, amount: card.amount }];
  const text = TAB_TEXT[tab];
  return {
    id: `${tripId}-${tab}`,
    tab,
    ...text,
    title: `${card.name} · ${card.travelClass}`,
    subtitle: `Leaves ${card.depart} from ${card.from}`,
    total: costs.reduce((sum, line) => sum + (line.amount ?? 0), 0),
    stats: [
      { value: card.depart, label: 'leave' },
      { value: card.arrive, label: 'arrive' },
      { value: card.duration, label: 'travel time' },
    ],
    costs,
    legs,
  };
}

type Context = Record<string, unknown>;

function legacyPlans(request: AgentRequest, ctx: Context, events: PlannedEvent[], journey: Journey, cards: TransportOption[]): TripPlans | undefined {
  if (cards.length < 3 || !events[0]) return undefined;
  const trip = ctx['trip'] as { origin: string; startDate: string; endDate: string; travellers: number };
  const venue = journey.stages.find((s): s is Stage & { event: NonNullable<Stage['event']> } => s.kind === 'event' && Boolean(s.event))?.event.place;
  const originPoint = MapPoint.safeParse(ctx['originPoint']);
  const legacy: TripContext = {
    origin: trip.origin,
    destination: events[0].placeText,
    startDate: trip.startDate,
    endDate: trip.endDate,
    deadline: events[0].at,
    venue: events[0].placeText,
    ...(originPoint.success ? { originPoint: originPoint.data } : {}),
    ...(venue ? { destinationPoint: venue } : {}),
  };
  const picks = pickTabs(cards);
  const backup = cards.find((c) => !Object.values(picks).includes(c));
  return TripPlans.parse({
    tripId: request.tripId,
    title: `${trip.origin} → ${events[0].placeText}`,
    subtitle: trip.startDate,
    perLabel: 'per person',
    travellers: journey.travellers,
    backup: backup ? { title: `${backup.name} · ${backup.travelClass}`, subtitle: `Leaves ${backup.depart}` } : { title: 'No backup option', subtitle: 'Only three options came back' },
    ctaNote: 'Test plans from the fake AI service.',
    plans: (['recommended', 'budget', 'comfort'] as const).map((tab) => toPlan(legacy, request.tripId, tab, picks[tab])),
  });
}

function eventsFor(request: AgentRequest, ctx: Context): PlannedEvent[] {
  const known = TripEvent.array().safeParse(ctx['events']);
  const trip = ctx['trip'] as TripHint | undefined;
  return plannedEvents(known.success ? known.data.map(({ label, at, placeText }) => ({ label, at, placeText })) : [], request.message, trip ?? {});
}

function reply(request: AgentRequest, status: AgentResponse['status'], data: AgentResponse['data'], sources: Source[] = [], warnings: string[] = []): AgentResponse {
  return { requestId: request.requestId, status, data, warnings, sources, schemaVersion: SCHEMA_VERSION };
}

async function replan(request: AgentRequest, backend: Backend, call: <T>(name: string, input: Record<string, unknown>) => Promise<T>, seen: TransportOption[]): Promise<AgentResponse> {
  const started = Date.now();
  const ctx = request.context;
  const current = Journey.safeParse(ctx['currentJourney']);
  const change = ctx['change'] as ReplanChangeInput | undefined;
  if (!current.success || !change?.stageId) return reply(request, 'failed', {}, [], ['A replan needs context.currentJourney and context.change']);
  const known = TripEvent.array().safeParse(ctx['events']);
  const events = known.success ? known.data.map(({ label, at, placeText }) => ({ label, at, placeText })) : [];
  const step = change.action === 'heal' ? 'heal_journey' : 'replan_journey';
  await backend.event({ requestId: request.requestId, step, status: 'started', agent: AGENT });
  let journey: Journey;
  try {
    const stageStatus = ctx['stageStatus'] as Record<string, string> | undefined;
    journey = await replanJourneyFromTools(call, { current: current.data, change, events, ...(stageStatus ? { stageStatus } : {}) });
  } catch (err) {
    if (!(err instanceof CannotPlan)) throw err;
    await backend.event({ requestId: request.requestId, step, status: 'failed', agent: AGENT, message: err.message });
    return reply(request, 'failed', {}, [], [err.message]);
  }
  const sources: Source[] = [...new Map(seen.map((c) => [`${c.mode}:${c.retrievedAt}`, { name: `search_transport:${c.mode}`, retrievedAt: c.retrievedAt }])).values()];
  await backend.event({ requestId: request.requestId, step, status: 'finished', agent: AGENT, durationMs: Date.now() - started, sources });
  return reply(request, 'success', { journey }, sources);
}

async function run(request: AgentRequest, token: string): Promise<AgentResponse> {
  const started = Date.now();
  const ctx = request.context;
  const backend = new Backend(String(ctx['toolBaseUrl'] ?? ''), token);
  const seen: TransportOption[] = [];
  const call = async <T,>(name: string, input: Record<string, unknown>): Promise<T> => {
    const out = await backend.tool<T>(name, input);
    if (name === 'search_transport') seen.push(...((out as { cards?: TransportOption[] }).cards ?? []));
    return out;
  };

  if (request.mode === 'replan') return replan(request, backend, call, seen);

  const events = eventsFor(request, ctx);
  const origin = MapPoint.safeParse(ctx['originPoint']);
  if (!events.length) return reply(request, 'needs_input', { question: 'Which events should I plan around? Tell me what, where and when.' });
  if (!origin.success) return reply(request, 'needs_input', { question: 'Where are you starting from?' });

  const trip = ctx['trip'] as { title?: string; origin?: string; travellers?: number } | undefined;
  const travellers = Number(trip?.travellers ?? ctx['travellers'] ?? 1);
  const title = trip?.title && trip.title !== 'New trip' ? trip.title : [trip?.origin ?? origin.data.name, ...events.map((e) => e.placeText)].join(' → ');

  await backend.event({ requestId: request.requestId, step: 'build_journey', status: 'started', agent: AGENT });
  let built;
  try {
    built = await buildJourneyFromTools(call, { tripId: request.tripId, title, travellers, origin: origin.data, events, sightseeing: /\bsightseeing\b/i.test(request.message) });
  } catch (err) {
    if (!(err instanceof CannotPlan)) throw err;
    await backend.event({ requestId: request.requestId, step: 'build_journey', status: 'needs_input', agent: AGENT, message: err.message });
    return reply(request, 'needs_input', { question: err.message });
  }
  const sources: Source[] = [...new Map(seen.map((c) => [`${c.mode}:${c.retrievedAt}`, { name: `search_transport:${c.mode}`, retrievedAt: c.retrievedAt }])).values()];
  await backend.event({ requestId: request.requestId, step: 'build_journey', status: 'finished', agent: AGENT, durationMs: Date.now() - started, sources });

  const plans = legacyPlans(request, ctx, events, built.journey, built.firstHopCards);
  return reply(request, 'success', { trip: { title, travellers, events }, journey: built.journey, ...(plans ? { plans } : {}) }, sources);
}

const app = Fastify({ logger: { level: 'info' } });

const MAX_RECEIVED = 200;
const received: { requestId: string; tripId: string; userId: string; context: Record<string, unknown>; receivedAt: string }[] = [];

function remember(request: AgentRequest): void {
  received.push({ requestId: request.requestId, tripId: request.tripId, userId: request.userId, context: request.context, receivedAt: now().toISOString() });
  if (received.length > MAX_RECEIVED) received.shift();
}

app.get('/health', async () => ({ ok: true }));

app.get<{ Querystring: { tripId?: string; requestId?: string } }>('/received', async (req) => ({
  runs: received.filter((r) => (!req.query.tripId || r.tripId === req.query.tripId) && (!req.query.requestId || r.requestId === req.query.requestId)),
}));

app.post('/run', async (req, reply) => {
  const request = AgentRequest.parse(req.body);
  remember(request);
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  try {
    return await run(request, token);
  } catch (err) {
    req.log.error({ err }, 'fake AI run failed');
    const message = err instanceof Error ? err.message : String(err);
    return reply.send({ requestId: request.requestId, status: 'failed', data: {}, warnings: [message], sources: [], schemaVersion: SCHEMA_VERSION } satisfies AgentResponse);
  }
});

await app.listen({ port: PORT, host: '127.0.0.1' });
