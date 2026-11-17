# TAVIRA — INTELLIGENT TRAVEL COMPANION & PLANNER — BACKEND TESTING & VERIFICATION GUIDE

> **Testing Scope:** Headless backend, REST APIs, WebSockets, external provider integrations, and multi-agent LangGraph orchestration. Zero frontend runtime or client dependencies.

---

## 1. Quick Verification Commands

| Command | Purpose | Expected Result |
| :--- | :--- | :--- |
| `npm run build` | TypeScript compile (`tsc`) | 0 errors, exit code 0 |
| `npm run smoke:api` | Fast-path end-to-end API smoke test (13 checks) | 13/13 passing (100%) |
| `npm run verify:apis` | Live network connectivity check to external APIs | 9 PASS, 1 NOT CONFIGURED |
| `npx tsx scripts/cross-service-test.ts` | Claude Tools companion live test (Steps 1–4) | 4/4 passing (100%) |
| `npx vitest run tests/integration/` | All 27 backend integration test suites | 27/27 suites passing |
| `npx vitest run tests/unit/` | Domain logic unit test suites | 100% passing |

---

## 2. API Smoke Testing (`npm run smoke:api`)

The automated script [scripts/api-smoke-test.ts](../scripts/api-smoke-test.ts) starts the Claude Tools companion server on port 3000, initializes the Fastify backend on port 4000, and verifies 13 core capabilities in sequence:

1. `GET /health` &rarr; 200 OK (`status: 'ok'`)
2. `GET /health/providers` &rarr; 200 OK (`providers` health map)
3. `GET /docs` & `/docs/json` &rarr; 200 OK (Swagger UI & OpenAPI 3.1)
4. `GET /api/v1/agents` &rarr; 200 OK (All 13 agents present)
5. `POST /api/v1/flights/search` &rarr; 200 OK (SerpApi Google Flights)
6. `POST /api/v1/layover/detect` &rarr; 200 OK (Connection & risk detection)
7. `POST http://localhost:3000/internal/tools/search_transport` &rarr; 200 OK (Train cards)
8. `POST http://localhost:3000/internal/tools/search_stays` &rarr; 200 OK (Hotel stays)
9. `POST /run` &rarr; 200 OK (3 validated trip proposals)
10. `POST /api/v1/translator/translate` &rarr; 200 OK (Multilingual text)
11. `POST /api/v1/personalization/profile` &rarr; 201 Created (Traveler DNA)
12. `POST /api/v1/disruptions/flights/lookup` &rarr; 200 OK (Flight status)
13. `POST /api/v1/voice/turn` &rarr; 200 OK (Spoken audio & UI payload)

---

## 3. Postman Collection Testing

Ready-to-run Postman files are stored in the `postman/` directory:
- Collection: [postman/Journey_AI_Engine.postman_collection.json](../postman/Journey_AI_Engine.postman_collection.json)
- Environment: [postman/Journey_AI_Engine.local.postman_environment.json](../postman/Journey_AI_Engine.local.postman_environment.json)

### Importing into Postman:
1. Open Postman &rarr; Click **Import**.
2. Select both JSON files from the `postman/` folder.
3. In the top right environment dropdown, select **Journey AI Engine — Local Environment**.
4. Run individual requests or run the entire collection with Newman:
   ```bash
   npx newman run postman/Journey_AI_Engine.postman_collection.json -e postman/Journey_AI_Engine.local.postman_environment.json
   ```

---

## 4. Live Provider Connectivity (`npm run verify:apis`)

Executes real HTTP queries over the public internet to verify provider endpoints and latency:
- **Groq Cloud LLM:** `openai/gpt-oss-120b` (Reasoning & Orchestration)
- **SerpApi:** Google Flights engine
- **Open-Meteo:** Live weather observations
- **OSRM:** Public Project OSRM transit calculations
- **OpenStreetMap Nominatim:** Geocoding
- **Frankfurter / ECB:** Foreign exchange daily reference rates
- **DeepL API:** Multilingual translation
- **UK FCDO:** Government travel safety advisories
- **Amadeus GDS:** Fails closed honestly (`NOT_CONFIGURED`) when sandbox keys are omitted.

---

## 5. Docker Deployment Testing

The backend-only stack runs MongoDB, Redis, and Fastify in isolated containers:

```bash
# Validate docker-compose configuration
docker compose config

# Build and launch backend infrastructure
docker compose up -d --build

# Inspect logs
docker compose logs -f backend

# Verify container health
docker compose ps
```
The health check queries `http://localhost:4000/health` automatically every 30 seconds.

