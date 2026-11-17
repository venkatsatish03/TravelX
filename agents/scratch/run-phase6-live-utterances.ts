import { voiceSessionService } from '../src/agents/voice-agent/services/voice-session.service.js';
import { voiceConversationService } from '../src/agents/voice-agent/services/voice-conversation.service.js';

process.env.LIVE_API_TEST = 'true';
process.env.NODE_ENV = 'development';

const UTTERANCES = [
  'Top restaurants in Japan',
  'Best restaurants in Tokyo',
  'Find restaurants near Shibuya',
  'Find vegetarian restaurants in Kyoto',
  'Translate hello into Japanese',
  'Plan a five-day trip to Tokyo'
];

async function run() {
  console.log('--- STARTING PHASE 6 LIVE VOICE UTTERANCE VALIDATION ---');
  const session = await voiceSessionService.createSession({ userId: 'u_phase6_live_tester' });
  console.log(`Initialized voice session: ${session.sessionId}`);

  for (const [idx, utterance] of UTTERANCES.entries()) {
    console.log(`\n======================================================`);
    console.log(`[UTTERANCE ${idx + 1}/6]: "${utterance}"`);
    console.log(`======================================================`);
    try {
      const startTime = Date.now();
      const turn = await voiceConversationService.processTurn({
        sessionId: session.sessionId,
        userId: 'u_phase6_live_tester',
        transcript: utterance
      });
      const elapsed = Date.now() - startTime;

      console.log(`✓ Status: SUCCESS (${elapsed}ms)`);
      console.log(`  Target Agent: ${turn.targetAgent}`);
      console.log(`  Spoken Text: "${turn.spokenText}"`);

      const payload = turn.uiPayload as any;
      if (payload) {
        const places = payload.curatedPlaces || payload.places;
        if (places && Array.isArray(places)) {
          console.log(`  Places Count: ${places.length}`);
          console.log(`  Sample Places:`);
          places.slice(0, 3).forEach((p: any, i: number) => {
            console.log(`    ${i + 1}. [${p.sourceProvenance || p.provider || 'OSM'}] ${p.name} (${p.city || p.locality || 'N/A'}) - lat: ${p.coordinates?.[1]}, lon: ${p.coordinates?.[0]} | rating: ${p.rating ?? 'undefined (unfabricated)'} | price: ${p.priceBand || p.priceStatus || 'UNKNOWN'}`);
          });
        }
        if (payload.plans || payload.tripPlans) {
          console.log(`  Trip Proposals Generated: Yes`);
        }
        if (payload.translation || payload.translatedText) {
          console.log(`  Translation Output: ${payload.translation || payload.translatedText}`);
        }
      }
    } catch (err: any) {
      console.error(`✗ FAILED for "${utterance}":`, err.message || err);
    }
  }
  console.log('\n--- PHASE 6 LIVE VALIDATION RUN COMPLETE ---');
}

run().catch((err) => {
  console.error('Fatal runner error:', err);
  process.exit(1);
});

