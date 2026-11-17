# Contributing to agents/ (AI team)

This branch, `agents-main`, is the AI team's branch for **agents (AI service, port 4000)**. It holds the full repo so pull requests into `integration` show only your changes.

## Rules

- **Work only inside `agents/`.** Never change `frontend/` or `backend/`, or files at the repo root. If you need a change there, ask that team.
- **Branches:** pull from and push to `agents-main`. Open pull requests into **`integration`**. Never push to, merge into, or open a pull request against `main`.
- **Shared contracts:** any change to `backend/src/shared/contracts/` needs the backend owner and the AI team to agree first. Both the backend and the agents import those files.
- **Secrets:** never commit `.env` files or API keys. Only `.env.example`, with empty or placeholder values, is committed. If a key is ever committed, tell the integration owner so it can be rotated.
- **Before opening a pull request**, run the checks below and fix anything they report.

## Checks

```bash
cd backend && npm ci && cd ../agents   # agents import the shared contracts, which need backend/node_modules
npm ci
npx tsc --noEmit           # must show 0 errors
npm run build              # tsc + scripts/link-contract-zod.mjs
GROQ_API_KEY= SERPAPI_API_KEY= GEMINI_API_KEY= DEEPL_API_KEY= GOOGLE_MAPS_API_KEY= WEATHER_API_KEY= \
  AMADEUS_CLIENT_ID= AMADEUS_CLIENT_SECRET= npx vitest run --pool=forks   # keys blanked so tests spend no paid quota
```
See `agents/INTEGRATION-CHANGES.md` for what the integration changed and what is still hard-coded in the planner.

## Day to day

```bash
git checkout agents-main
git pull origin agents-main
# ... work inside agents/ ...
git add agents/
git commit -m "Short description"
git push origin agents-main
# then open a pull request: agents-main → integration
```
