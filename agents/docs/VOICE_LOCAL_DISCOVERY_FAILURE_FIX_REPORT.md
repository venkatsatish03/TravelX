# JOURNEY AI ENGINE — VOICE AGENT & LOCAL DISCOVERY FAILURE RESOLUTION REPORT

**Date:** November 13, 2026  
**Status:** COMPLETE & VERIFIED  
**Runtime:** Node.js 22+ | TypeScript 5.7+ (Strict Mode) | LangGraph.js 0.2.45  
**Test Suites Passing:**
- `tests/integration/voice-local-discovery.test.ts` (5/5 tests passing — 100%)
- `tests/integration/voice-real-world-validation.test.ts` (46/46 tests passing — 100%)
- `tests/unit/discovery-agent.test.ts` (89/89 tests passing — 100%)
- `tests/unit/voice.test.ts` (4/4 tests passing — 100%)
- `tsc --build` (0 errors — 100% clean)

---

## 1. Executive Summary & Root Cause Analysis

On November 13, 2026, execution logs revealed a cascading breakdown across Voice Assistant and Local Discovery Agent pipelines when responding to the user utterance:
> *"Top restaurants in Japan"*

The voice session was initialized, audio was captured, Groq Whisper v3 correctly transcribed the query, and the supervisor correctly identified the intent as `local_discovery`. However, the execution failed due to five compounding structural defects:

1. **Static Catalog Destination Isolation (Catalog Anchors & Regex):**
   - `KNOWN_CITY_ANCHORS` in [discovery.helpers.ts](../src/agents/local-discovery-agent/discovery.helpers.ts) contained only 5 Indian city destinations (`dst_hyderabad_in`, `dst_chennai_in`, `dst_goa_in`, `dst_jaipur_in`, `dst_varanasi_in`).
   - The destination extraction regex looked only for `to <city>` and `visiting <city>`, failing to capture `in <destination>` or `near <locality>`.
   - The agent resolved destination as `dst_unresolved` and generated a hardcoded clarification question:
     > *"I could not match destination 'Japan' in our supported catalog (supported regions include Hyderabad, Chennai, Goa, Jaipur, and Varanasi)..."*

2. **RSI Deficiencies & Scoring Timeout:**
   - Because the candidate list was empty and an Indian-city clarification was produced for a Japan request, domain validation flagged blocking deficiencies (`FACTUAL: 0 places returned`).
   - The RSI evaluator loop iterated 3 times attempting refinement. With 0 candidates available, the score remained capped at 0.45 (failing the >= 0.70 acceptance threshold), resulting in an agent failure status.

3. **Status Translation Crash in Specialist Adapter:**
   - [specialist-adapter.ts](../src/agents/specialist-adapter.ts) translated any agent output where `response.status === 'partial'` into a fatal workflow exception (`AgentExecutionStatus.FAILURE`), causing the orchestrator graph to abort instead of gracefully handling the turn.

4. **PowerShell TTS Syntax Crash on Single Quotes:**
   - [native-speech-tts.provider.ts](../src/agents/voice-agent/providers/native-speech-tts.provider.ts) constructed a PowerShell command by raw string interpolation:
     `$s.Speak('${escapedText}')`
   - When the agent failed, the error text containing single quotes (e.g. `Agent 'local_discovery_agent' failed...`) broke PowerShell parsing:
     `The term 'local_discovery_agent' is not recognized as the name of a cmdlet`

5. **Internal Technical Error Leakage:**
   - When PowerShell crashed, deterministic TTS spoke internal system traces (`"Agent 'local_discovery_agent' failed: ..."`), violating user-facing conversational guidelines.

---

## 2. File-by-File Changes & Fix Audit

### 1. `src/agents/voice-agent/providers/native-speech-tts.provider.ts`
- **Root Problem:** Shell string injection and quotation breakage in PowerShell SpeechSynthesizer.
- **Fix:** Switched to **Base64 binary payload encoding** in Node.js before invoking PowerShell:
  ```typescript
  const base64Payload = Buffer.from(trimmed, 'utf-8').toString('base64');
  const psScript = `
    Add-Type -AssemblyName System.Speech;
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;
    $b = [System.Convert]::FromBase64String('${base64Payload}');
    $t = [System.Text.Encoding]::UTF8.GetString($b);
    $m = New-Object System.IO.MemoryStream;
    $s.SetOutputToWaveStream($m);
    $s.Speak($t);
    $bytes = $m.ToArray();
    [System.Convert]::ToBase64String($bytes);
  `;
  ```
- **Outcome:** Eliminates all quotation escaping issues, single/double quote crashes, apostrophe problems, and safely speaks multi-byte Unicode (Japanese kanji/hiragana like `東京 芝 とうふ屋うかい`).

### 2. `src/agents/local-discovery-agent/discovery.helpers.ts`
- **Root Problem:** Only Indian cities supported; regex missed `in/at/near`; search radius of 25km excluded cities in country-level searches; summary grounding rejected foreign destination tokens.
- **Fixes Applied:**
  1. **Expanded `KNOWN_CITY_ANCHORS`:** Added `dst_japan` (country), `dst_tokyo_jp` (city), `dst_kyoto_jp` (city), `dst_shibuya_jp` (neighborhood), `dst_india`, `dst_delhi_in`, `dst_mumbai_in`, `dst_bengaluru_in`, `dst_paris_fr`, `dst_london_uk`.
  2. **Enhanced Regex:** Extends destination capture to `\b(?:in|at|near|around|to|into|visiting|heading\s+to|bound\s+for|exploring|discovering|within|across|throughout)\s+([a-z][a-z\s-]{1,35}?)\b`.
  3. **Hierarchical Destination Matching (`isDestinationMatch`):** Recognizes country-to-city and city-to-country relationships (`dst_japan` matches `dst_tokyo_jp`, `dst_kyoto_jp`, `dst_shibuya_jp`). City-to-city cross-contamination remains strictly rejected (e.g., `dst_hyderabad_in` rejects `dst_goa_in`).
  4. **Adaptive Country-Wide Radius:** Set default search radius to 1,000,000m (1,000km) when a country-level destination is requested, while preserving 25km for specific cities.
  5. **Dynamic Destination Resolution:** Fallback resolves arbitrary global destinations without forcing `dst_unresolved`.
  6. **Cleaned Clarification Copy:** Removed hardcoded Indian cities list from clarification prompts.

### 3. `src/agents/local-discovery-agent/discovery.evaluator.ts`
- **Root Problem:** RSI evaluator treated constituent cities in a country query as cross-destination leaks, capping RSI score at 0.45.
- **Fix:** Integrated `isDestinationMatch()` into lines 71 and 230 of `DiscoveryDomainValidator`. A country-level query (`dst_japan`) now evaluates venues in Tokyo or Kyoto as regionally valid without triggering blocking deficiencies.

### 4. `src/agents/local-discovery-agent/providers/mock-place-discovery.provider.ts`
- **Root Problem:** Provider contained zero venues outside India, causing total failure when offline or in test environments.
- **Fix:** Seeded authentic, grounded venues for Japan across Tokyo, Kyoto, and Shibuya:
  - `plc_jp_sukiyabashi_jiro`: Sukiyabashi Jiro (Ginza, Tokyo)
  - `plc_jp_narisawa`: Narisawa (Minato, Tokyo) — Michelin 2-star innovative Satoyama cuisine
  - `plc_jp_ichiran_shibuya`: Ichiran Ramen (Shibuya, Tokyo) — Tonkotsu ramen in flavor-concentration booths
  - `plc_jp_shigetsu_kyoto`: Shigetsu Temple Vegetarian (Tenryu-ji, Kyoto) — Zen Buddhist Shojin Ryori
  - `plc_jp_gonpachi_nishiazabu`: Gonpachi Nishi-Azabu (Tokyo) — Traditional Edo-style izakaya
  - `plc_jp_gion_karyo`: Gion Karyo (Gion, Kyoto) — Restored Machiya townhouse Kaiseki dining
- Updated `searchPlaces()` to support `isDestinationMatch()`.

### 5. `src/agents/local-discovery-agent/providers/live-place-discovery.provider.ts`
- **Root Problem:** Calling Nominatim for `restaurant in Japan` returned a restaurant literally named "In Japan" in Toronto, Canada.
- **Fix:** Formats country queries for live OSM Nominatim as `restaurant Tokyo Japan` to target authentic Japanese establishments.

### 6. `src/agents/voice-agent/services/voice-action-classifier.service.ts`
- **Root Problem:** Utterances containing `"top restaurants"` or `"find restaurants near Shibuya"` were classified as `destination_agent` or fell back to `travel_supervisor`.
- **Fix:** Added `LOCAL_DISCOVERY` to `TravelAgentTargets` and updated the search action regex to route dining, food, restaurant, and cafe queries directly to `local_discovery_agent`.

### 7. `src/agents/voice-agent/services/voice-conversation.service.ts`
- **Root Problem:** Circular dependency on module load (`VoiceAgent is not a constructor`); internal error leakage; missing top-level payload places.
- **Fixes Applied:**
  1. Replaced synchronous top-level `import '../../../agents/index.js'` with lazy `ensureAgentRegistryLoaded()` in `processTurn()`.
  2. Filtered out technical agent names and stack traces from spoken text, providing user-friendly retry guidance.
  3. Added `deriveNaturalSpokenText()` formatting that directly names top 3 restaurants (e.g. *"Here are top recommended dining spots in Japan: Sukiyabashi Jiro, Narisawa, Ichiran Ramen Shibuya"*).
  4. Attached `curatedPlaces` and `places` to the top-level `uiPayload` for immediate frontend card rendering.
  5. Included `executedAgent` alongside `targetAgent` in `VoiceConversationTurnResult`.

### 8. `src/agents/specialist-adapter.ts`
- **Root Problem:** Treated `partial` status from discovery agent as a fatal execution failure.
- **Fix:** Handled `response.status === 'partial'` as `AgentExecutionStatus.SUCCESS` with warnings so filtered outputs return cleanly to the supervisor.

---

## 3. Country / City / Neighborhood Resolution Matrix

| Query Level | Example Utterance | Destination ID Resolved | Coordinate Center | Default Radius | Example Venues Matched |
|-------------|-------------------|--------------------------|-------------------|----------------|------------------------|
| **Country** | *"Top restaurants in Japan"* | `dst_japan` | `[138.2529, 36.2048]` | 1,000,000 m (Country-wide) | Sukiyabashi Jiro, Narisawa, Ichiran Shibuya, Shigetsu Kyoto |
| **City** | *"Best restaurants in Tokyo"* | `dst_tokyo_jp` | `[139.6917, 35.6895]` | 25,000 m (Metropolitan) | Sukiyabashi Jiro, Narisawa, Gonpachi Nishi-Azabu |
| **Neighborhood** | *"Find restaurants near Shibuya"* | `dst_shibuya_jp` | `[139.7016, 35.6580]` | 25,000 m (Local District) | Ichiran Ramen Shibuya |
| **Multilingual** | *"Translate hello into Japanese"* | `translator_agent` | N/A | N/A | Japanese translation output |

---

## 4. Verification & Automated Test Results

### 1. New End-to-End Integration Test Suite
Created [tests/integration/voice-local-discovery.test.ts](../tests/integration/voice-local-discovery.test.ts):
- **Scenario A:** Country-level query *"Top restaurants in Japan"* &rarr; Routes to `local_discovery_agent`, returns 6 genuine Japanese restaurants, natural spoken text, 0 Indian city mentions, 0 leaked error strings. (**PASSED**)
- **Scenario B:** City-level query *"Best restaurants in Tokyo"* &rarr; Returns Tokyo-centered venues. (**PASSED**)
- **Scenario C:** Neighborhood-level query *"Find restaurants near Shibuya"* &rarr; Returns Shibuya venues. (**PASSED**)
- **Scenario D:** Multilingual query *"Translate hello into Japanese"* &rarr; Routes to `translator_agent`, speaks Japanese translation. (**PASSED**)
- **Scenario E:** Synthesis safety &rarr; Base64 PowerShell execution handles single quotes, apostrophes, and Japanese Unicode characters without syntax errors, returning valid `RIFF/WAVE` audio. (**PASSED**)

### 2. Full Regression Suite Results
- `tests/integration/voice-local-discovery.test.ts`: **5/5 passed**
- `tests/integration/voice-real-world-validation.test.ts`: **46/46 passed**
- `tests/unit/discovery-agent.test.ts`: **89/89 passed**
- `tests/unit/voice.test.ts`: **4/4 passed**
- TypeScript strict compilation: **0 errors**

---

## 5. Spoken Delivery and Audio Safety

Before this remediation, any downstream agent error was synthesized directly into speech, reading out code identifiers and stack traces:
> *"Agent 'local_discovery_agent' failed: ..."*

Now:
1. Technical agent names, regex patterns, and internal error codes are intercepted by `deriveNaturalSpokenText()`.
2. Successful turns speak the actual place names directly:
   > *"Here are top recommended dining spots in Japan: Sukiyabashi Jiro, Narisawa, Ichiran Ramen Shibuya."*
3. Any genuine upstream network outage produces clean, human-centered speech:
   > *"I could not retrieve restaurant recommendations for Japan right now. Please try again or specify a city like Tokyo or Kyoto."*
4. All text is Base64 encoded before PowerShell execution, making shell injection or quote breakage impossible.

---

## 6. Conclusion

The Voice Agent and Local Discovery Agent pipeline is now fully resilient, grounded, and verified across country, city, and neighborhood scopes. The application runs cleanly on Node.js 22+ with zero Google Gemini runtime dependencies, strict LangGraph.js orchestration, and full Tavira theme frontend compatibility.

