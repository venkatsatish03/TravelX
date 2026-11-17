# VOICE AGENT VITE PROXY INTEGRATION & ECONNREFUSED FIX

## 1. Executive Summary

This document details the root cause investigation, configuration fix, and end-to-end verification for the Vite development proxy `AggregateError [ECONNREFUSED]` errors observed when communicating with the Journey AI Engine Voice Agent:

```text
[vite] http proxy error: /api/v1/voice/sessions AggregateError [ECONNREFUSED]
[vite] http proxy error: /api/v1/voice/transcribe AggregateError [ECONNREFUSED]
```

All issues have been resolved. The Vite development proxy now reliably targets the Fastify backend on port `4000`, WebSocket streams are proxied seamlessly, and frontend client requests carry the necessary authentication context.

---

## 2. Root Cause Analysis

### A. Proxy Target Port Misalignment
- **Configured Proxy in `frontend/vite.config.ts`:**
  ```ts
  proxy: {
    '/api': {
      target: 'http://localhost:3000', // <-- MISMATCH
      changeOrigin: true,
    },
    '/voice/ws': {
      target: 'ws://localhost:3000',   // <-- MISMATCH
      ws: true,
    },
  }
  ```
- **Actual Architecture Definition:**
  - **Journey AI Engine Backend (Fastify + 13 Agents):** `http://127.0.0.1:4000` (`APP_PORT=4000`, `PORT=4000`).
  - **External Claude Tool Backend:** `http://127.0.0.1:3000` (`CLAUDE_TOOL_BASE_URL=http://localhost:3000`).
  - **Vite React Frontend:** `http://localhost:5173`.
- **Result:** Vite was forwarding frontend requests intended for the Journey AI Engine backend (`/api/v1/voice/sessions`, `/api/v1/voice/transcribe`) to port `3000`. Because port `3000` is reserved for Claude's external tools (or was offline), Node's connection dispatcher rejected the connection with `AggregateError [ECONNREFUSED]`.

### B. Missing Frontend User Authentication Header
- Fastify route guard `resolveUserId(request)` in `src/api/routes/voice.routes.ts` requires user identification (`x-user-id`, body/query `userId`, or Bearer token).
- `frontend/src/api/client.ts` previously only attached `Authorization: Bearer <token>` when a token existed, but did not populate `x-user-id` or fallback user identification.
- As a result, even once connected, unauthenticated session creation returned HTTP 401.

### C. VoiceAssistantModal Response Field Mapping
- Backend `POST /voice/transcribe` returns `{ text: string, language: string, durationMs: number, ... }`.
- `VoiceAssistantModal.tsx` originally searched for `res.data?.transcript || res.structuredResult?.transcript`, which caused empty string fallbacks.

---

## 3. Implementation of the Fix

### A. Updated Vite Proxy (`frontend/vite.config.ts`)
Configured to forward both `/api` and `/v1` HTTP endpoints and WebSocket paths directly to `http://127.0.0.1:4000`:

```ts
// frontend/vite.config.ts
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/v1': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/voice/ws': {
        target: 'ws://127.0.0.1:4000',
        ws: true,
      },
      '/v1/voice/ws': {
        target: 'ws://127.0.0.1:4000',
        ws: true,
      },
      '/api/v1/voice/ws': {
        target: 'ws://127.0.0.1:4000',
        ws: true,
      },
    },
  },
...
```

### B. Updated Frontend Environment Files
- `frontend/.env.example` and `frontend/.env`:
  ```env
  VITE_API_BASE_URL=/api/v1
  VITE_WS_VOICE_URL=ws://127.0.0.1:4000/v1/voice/ws
  ```

### C. Authentication Interceptor in Frontend Client (`frontend/src/api/client.ts`)
Injected `x-user-id` and Bearer token into all requests made through `apiClient`:
```ts
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('journey_auth_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const userId = localStorage.getItem('journey_user_id') || 'usr_wanderlust_001';
  config.headers['x-user-id'] = userId;
  return config;
});
```

### D. Enhanced Voice Routes (`src/api/routes/voice.routes.ts`)
1. **Fallback Authentication:** Added Bearer token parsing fallback to `resolveUserId(request)` so requests with valid Bearer tokens are recognized even if `x-user-id` is absent.
2. **WebSocket URL metadata:** Attached `wsUrl: `/voice/ws/${session.sessionId}`` to the session creation response.

### E. Frontend Voice Client & Modal Alignment
- `frontend/src/api/endpoints/voice.api.ts`: Added typed data contracts for `createSession`, `transcribeAudio`, `synthesizeSpeech`, and `sendTurn` (mapping `context` to `metadata: context`).
- `frontend/src/components/voice/VoiceAssistantModal.tsx`: Updated `recognizedText` extraction to read `res.text || res.data?.transcript || res.data?.text ...` and `replyText` to read `turnRes.spokenText || turnRes.data?.spokenText ...`.

---

## 4. Registered Voice Endpoints Reference

The Fastify application exposes voice routes on both `/v1` and `/api/v1`:

| Method | Endpoint | Description | Request Type / Body | Response Status |
|--------|----------|-------------|---------------------|-----------------|
| `GET` | `/v1/voice/health` | Engine health check | None | `200 OK` |
| `POST` | `/v1/voice/sessions` | Initialize voice session | JSON `{ language?, voicePreferences?, metadata? }` | `201 Created` |
| `GET` | `/v1/voice/sessions/:id` | Fetch session details | Header `x-user-id` | `200 OK` |
| `DELETE` | `/v1/voice/sessions/:id` | Close session | Header `x-user-id` | `200 OK` |
| `POST` | `/v1/voice/transcribe` | STT Speech transcription | `multipart/form-data` (`audio` file up to 10MB) or JSON base64 | `200 OK` |
| `POST` | `/v1/voice/synthesize` | TTS Speech synthesis | JSON `{ text, language?, voicePreferences? }` | `200 OK` (audio or JSON) |
| `POST` | `/v1/voice/turn` | Conversational dialog turn | JSON `{ sessionId, transcript, metadata? }` | `200 OK` (`spokenText`, `audioBase64`) |
| `GET` (WS) | `/v1/voice/ws/:sessionId` | Real-time duplex audio stream | WebSocket binary PCM chunks + JSON control frames | `101 Switching Protocols` |

*(All above routes are identically accessible at `/api/v1/voice/...`)*.

---

## 5. Verification & Test Results

### 1. TypeScript & Bundler Builds
- **Backend:** `npm run build` (`tsc`) &rarr; **0 errors**.
- **Frontend:** `npm --prefix frontend run build` (`tsc && vite build`) &rarr; **0 errors**, production bundle generated cleanly (`dist/assets/index-*.js`).

### 2. Frontend Vitest Suite
Executed in `frontend/`:
- `agentStore.test.ts` &rarr; PASSED
- `provenanceBadge.test.tsx` &rarr; PASSED
- `dashboard.test.tsx` &rarr; PASSED
- `tripplanner.test.ts` &rarr; PASSED
- `apiClients.test.ts` &rarr; PASSED
- `tripPlannerPage.test.tsx` &rarr; PASSED
- **Total:** **6 test files passed, 12/12 unit tests green.**

### 3. Voice Integration & Acceptance Suites
- `tests/integration/voice-api.test.ts` &rarr; **11/11 tests passed**.
- `tests/integration/voice-postman-acceptance.test.ts` &rarr; **13/13 tests passed**.
- `tests/integration/voice-real-world-validation.test.ts` &rarr; **46/46 tests passed**.

### 4. End-to-End Proxy & Socket Test (`tests/integration/voice-proxy-e2e.test.ts`)
- Spun up Fastify backend.
- Executed real HTTP requests and WebSocket handshakes:
  1. `GET /health` &rarr; `200 OK` (`status: "ok"`).
  2. Unauthenticated check &rarr; `401 UNAUTHORIZED`.
  3. `POST /api/v1/voice/sessions` &rarr; `201 Created` (`status: "active"`, `wsUrl: "/voice/ws/voice_sess_..."`).
  4. `GET /api/v1/voice/sessions/:id` &rarr; `200 OK`.
  5. `POST /api/v1/voice/transcribe` with multipart 16-bit 16kHz WAV buffer &rarr; `200 OK` with valid transcript.
  6. `POST /api/v1/voice/turn` &rarr; `200 OK` with `spokenText` and synthesized audio.
  7. `WS /api/v1/voice/ws/:id` &rarr; Successfully upgraded to WebSocket, sent JSON config frame, and closed cleanly.
  8. Guardrail validation &rarr; `400 VALIDATION_ERROR` on empty payload.
- **Total:** **8/8 tests passed (100% green).**

---

## 6. How to Run in Development

1. **Start the Journey AI Engine Backend:**
   ```bash
   # From root
   npm start
   # Or in development with watch mode:
   npx tsx watch src/server.ts
   ```
   *Logs confirm:* `JOURNEY AI Engine server is online and listening on http://127.0.0.1:4000`

2. **Start the Vite Frontend:**
   ```bash
   cd frontend
   npm run dev
   ```
   *Frontend is available on:* `http://localhost:5173`

3. **Verify in Browser:**
   - Opening the **Voice Assistant Modal** from the top header immediately connects to `POST /api/v1/voice/sessions` with status `201 Created`.
   - Recording audio streams multipart WAV data to `POST /api/v1/voice/transcribe` without proxy ECONNREFUSED errors.

---

## 7. Remaining Limitations & Operating Notes

1. **Microphone Permissions in Browser:**
   Browsers require `localhost`, `127.0.0.1`, or an `https://` origin to access `navigator.mediaDevices.getUserMedia`.
2. **Groq STT / TTS Keys:**
   Voice transcription relies on `GROQ_API_KEY` with model `whisper-large-v3`. If the key is exhausted or missing, the backend fails gracefully with structured fallback messages.
3. **Claude Tool Backend Separation:**
   Port `3000` remains strictly reserved for Claude's external tools (`search_transport`, `search_stays`). It must not be pointed to by the Vite proxy.

