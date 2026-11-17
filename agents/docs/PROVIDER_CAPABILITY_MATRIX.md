# JOURNEY AI ENGINE — PROVIDER CAPABILITY MATRIX
## EXTERNAL APIS, INTEGRATION PROTOCOLS & DATA INTEGRITY GUARANTEES

> **Data Integrity Policy:** Journey AI Engine adheres to a strict fail-closed data policy. When external API keys or credentials are absent or exhausted, the system returns `NOT_CONFIGURED` or `ERROR` honestly. **Zero fake flight numbers, fabricated PNRs, simulated hotel inventory, or synthetic hospital certifications.**

---

## 1. Provider Status & Configuration Matrix

| Provider / Service | Functional Category | Protocol / Endpoint | Auth Mechanism | Production Status | Fallback / Circuit Breaker Behavior |
|---|---|---|---|---|---|
| **SerpApi Google Flights** | Flight Search & Carbon | `https://serpapi.com/search.json?engine=google_flights` | API Key (`SERPAPI_API_KEY`) | **ACTIVE** (Verified Live) | 5-failure threshold, 30s cooldown; fails closed with `NOT_CONFIGURED` if key missing. |
| **Groq Cloud LLM** | Reasoning & Orchestration | `https://api.groq.com/openai/v1/chat/completions` (`openai/gpt-oss-120b`) | Bearer Token (`GROQ_API_KEY`) | **ACTIVE** | Circuit breaker, retries with exponential backoff. |
| **Groq Cloud Vision** | Sign / Menu OCR | `https://api.groq.com/openai/v1/chat/completions` (`qwen/qwen3.8-27b`) | Bearer Token (`GROQ_API_KEY`) | **ACTIVE** | Base64 multimodal vision turns; schema validation. |
| **Groq Whisper Large v3** | Voice Speech-to-Text | `https://api.groq.com/openai/v1/audio/transcriptions` (`whisper-large-v3`) | Bearer Token (`GROQ_API_KEY`) | **ACTIVE** | Audio duration & MIME validation (WAV/PCM/MP3/M4A). |
| **OpenStreetMap Overpass** | POI & Facility Search | `https://overpass-api.de/api/interpreter` | None (Public API / User-Agent) | **ACTIVE** | 12s timeout; automatic fallback to OSM Nominatim. |
| **OpenStreetMap Nominatim** | Geocoding & City Search | `https://nominatim.openstreetmap.org/search` | None (Public API / User-Agent) | **ACTIVE** | 1 req/sec rate limit compliance; LRU cache. |
| **OSRM Routing Engine** | Transit Times & Distances | `https://router.project-osrm.org/route/v1/` | None (Public API) | **ACTIVE** | Driving, walking, and transit distance routing. |
| **Frankfurter / ECB FX** | Currency Exchange | `https://api.frankfurter.app/latest` | None (Public European Central Bank) | **ACTIVE** | Daily reference rates for 30+ currencies; in-memory cache. |
| **US Department of State** | Consular Travel Advisories | Official Consular Advisory Feed | None (Public Consular Feed) | **ACTIVE** | 4-tier advisory normalization (`Level 1` to `Level 4`). |
| **MEA India** | Indian Consular Advisories | Official MEA Circulars & Advisories | None (Public MEA Circulars) | **ACTIVE** | Diplomatic security advisory normalization. |
| **UK FCDO** | Foreign Travel Advice | UK Gov Travel Advice API | None (Public Gov Feed) | **ACTIVE** | Normalized safety levels across 200+ territories. |
| **Australia Smartraveller** | Consular Advisories | Smartraveller DFAT RSS / JSON | None (Public DFAT Feed) | **ACTIVE** | 4-level security assessment normalization. |
| **NOAA METAR Weather** | Aviation Weather & Delays | `https://aviationweather.gov/api/data/metar` | None (Public NOAA Aviation) | **ACTIVE** | Airport METAR observations (wind, ceiling, visibility). |
| **Open-Meteo API** | Severe Weather & Climate | `https://api.open-meteo.com/v1/forecast` | None (Public Open-Meteo) | **ACTIVE** | Hourly precipitation, temperature, wind gusts. |
| **DeepL Translation API** | Translation & Keigo/Formality | `https://api-free.deepl.com/v2/translate` | DeepL Auth Key (`DEEPL_API_KEY`) | **ACTIVE** | Groq Multilingual fallback if DeepL unavailable. |
| **Amadeus GDS** | Flight & Hotel Booking Engine | `https://api.amadeus.com/v1/security/oauth2/token` | OAuth 2.0 Client Credentials | **NOT_CONFIGURED** | Fails closed honestly: returns `NOT_CONFIGURED` without mock inventory. |
| **MongoDB** | Persistent Storage | `mongodb://localhost:27017/journey` | Connection URI | **ACTIVE** | Multi-collection storage for profiles, logs, and sessions. |
| **Redis** | Distributed Cache & Rate Limiting | `redis://localhost:6379` | Connection URI | **DEGRADED** | In-memory LRU cache fallback active when offline. |

---

## 2. Circuit Breaker & Rate Limiting Specifications

Each external provider adapter inherits from `BaseProviderAdapter` (`src/core/providers/base-provider.adapter.ts`):
- **Failure Threshold:** 5 consecutive failures trips circuit breaker to `OPEN`.
- **Cooldown Window:** 30,000 ms before entering `HALF_OPEN` probe state.
- **Success Threshold:** 2 consecutive successful responses in `HALF_OPEN` resets to `CLOSED`.
- **Timeout Management:** Strict 12-second AbortController on all upstream HTTP requests.
- **Cache TTL:** Configurable per provider category (e.g. 15 minutes for flight queries, 24 hours for currency FX).

