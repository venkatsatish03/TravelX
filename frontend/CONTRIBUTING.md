# Contributing to frontend/ (UI team)

This branch, `Frontend-main`, is the UI team's branch for **frontend (Expo app)**. It holds the full repo so pull requests into `integration` show only your changes.

## Rules

- **Work only inside `frontend/`.** Never change `backend/` or `agents/`, or files at the repo root. If you need a change there, ask that team.
- **Branches:** pull from and push to `Frontend-main`. Open pull requests into **`integration`**. Never push to, merge into, or open a pull request against `main`.
- **Shared contracts:** any change to `backend/src/shared/contracts/` needs the backend owner and the AI team to agree first. Both the backend and the agents import those files.
- **Secrets:** never commit `.env` files or API keys. Only `.env.example`, with empty or placeholder values, is committed. If a key is ever committed, tell the integration owner so it can be rotated.
- **Before opening a pull request**, run the checks below and fix anything they report.

## Checks

```bash
cd frontend
npm ci
npm run typecheck          # tsc --noEmit, must show 0 errors
npx expo export --platform android --output-dir /tmp/tavira-android   # the bundle must build
```

## Day to day

```bash
git checkout Frontend-main
git pull origin Frontend-main
# ... work inside frontend/ ...
git add frontend/
git commit -m "Short description"
git push origin Frontend-main
# then open a pull request: Frontend-main → integration
```
