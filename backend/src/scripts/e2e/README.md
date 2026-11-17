# End-to-end run

`npm run e2e` starts a real API process, the fake AI service and an e2e copy of the database (`MONGODB_URL`, database `<name>_e2e`), runs every flow, and writes `docs/E2E-REPORT.md`.

## Modes

| Command | Providers | Live calls |
| --- | --- | --- |
| `npm run e2e` | **Replay** (the default). Every provider answer comes from `fixtures/`, and HTTP to providers is blocked. | 0, checked by a requirements case |
| `npm run e2e -- --live` | Real RailRadar, SerpApi, Nominatim and OSRM, with the copied provider cache. | Capped at 5 SerpApi and 3 RailRadar; the run aborts if a cap is exceeded |
| `npm run e2e -- --live --record` | Real providers, same caps, and the answers are written to `fixtures/`. | Same caps. A full run needs more than 3 RailRadar calls, so a recording run needs the caps raised by hand |
| `npm run e2e -- --synthetic --record` | The synthetic test world (`src/testing/e2e-world.ts`) answers every provider request, and the answers are written to `fixtures/`. | 0 real calls. Nothing is merged into the real quota |

## Pinned clock

Replay pins the clock of the runner, the API and the fake AI to **10:00 IST today** (`E2E_FAKE_NOW`, with `E2E_FAKE_NOW_SET_AT` so all three share one offset), and it then advances in real time. Every time-based rule reads `now()` from `src/shared/clock.ts`: past-date guards, the departure windows, busy and stale runs, seed dates, auto-heal signals and the watcher, check-in and location validation, and the fake AI. So a replay run behaves the same at any hour. `E2E_FAKE_NOW` is ignored when `NODE_ENV=production`. Live and record runs use the real clock.

## Fixtures

`fixtures/<provider>/<hash>.json` holds one provider answer per cache key: `{ provider, key, value }`. They are taken at the `cached()` layer in `src/providers/live/cache.ts`, which every provider request goes through, so keys never contain an API key. Recording also replaces any API key it finds with `[redacted]`, and a requirements case checks that no key or contact email is in the files.

Dates in keys and values are stored as `@D+n@`, n days after the recording day, so a replay on a later day shifts them by the same number of days. Only the `chennai` demo dates feed provider searches, and they are fixed offsets from today, so replays match on any day.

`fixtures/MANIFEST.json` says when and how the fixtures were recorded. The fixtures in the repo now are **synthetic** (`--synthetic --record`). Re-record them from real providers with `--live --record` when the RailRadar quota allows.

`SAMPLE-JOURNEY.json` is written only by live runs.
