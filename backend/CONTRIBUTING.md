# Contributing to backend/ (backend team)

This branch, `backend-main`, is the backend team's branch for **backend (Fastify API, port 3000)**. It holds the full repo so pull requests into `integration` show only your changes.

## Rules

- **Work only inside `backend/`.** Never change `frontend/` or `agents/`, or files at the repo root. If you need a change there, ask that team.
- **Branches:** pull from and push to `backend-main`. Open pull requests into **`integration`**. Never push to, merge into, or open a pull request against `main`.
- **Shared contracts:** any change to `backend/src/shared/contracts/` needs the backend owner and the AI team to agree first. Both the backend and the agents import those files.
- **Secrets:** never commit `.env` files or API keys. Only `.env.example`, with empty or placeholder values, is committed. If a key is ever committed, tell the integration owner so it can be rotated.
- **Before opening a pull request**, run the checks below and fix anything they report.

## Checks

```bash
cd backend
npm ci
npm run typecheck          # tsc --noEmit && tsc -p dev
npm test                   # vitest, in-memory MongoDB and fake provider APIs (no paid quota)
```
Do not run `npm run e2e -- --live` without the integration owner's go: it spends SerpApi and RailRadar quota.

## Day to day

```bash
git checkout backend-main
git pull origin backend-main
# ... work inside backend/ ...
git add backend/
git commit -m "Short description"
git push origin backend-main
# then open a pull request: backend-main → integration
```
