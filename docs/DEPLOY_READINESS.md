# Deploy readiness (Dec 2026)

Goal: a working app on Render (`render.yaml`), built from `main`. AWS (`infra/`) is out of scope.
Start point: tag `base/pre-deploy-readiness`.

## Exit condition

1. All suites green: `./mvnw verify`, `uv run ruff check . && uv run pytest`, `npm run lint && npm run coverage && npm run build`.
2. Both images build: `deploy/render/app.Dockerfile`, `ai-service/Dockerfile`.
3. Render-mode smoke test passes against the built images (fresh Postgres 17 + Redis, real keys, `DEV_KEYS=false`,
   `OPTIMIZE_QUEUE=http`, `WORKER_ENABLED=false`, 512 MB limit, SPA served by core-api).
4. Codex review finds nothing high, or 3 review rounds have run (escalation limit, then the user decides).
5. Release PR `develop` -> `main` open. Merging it and creating the Blueprint are the user's calls.

## What was fixed

| Area | Problem | Fix |
|---|---|---|
| Sign-in | Two refreshes at once could deadlock in Postgres (CI red since 2026-11-27) | Refresh and revoke take a per-family advisory lock first; revoke only touches active tokens |
| Sign-in | A replay or logout racing a rotation could leave the new token alive | Same family lock: the revoke runs after the rotation commits and sees the new token |
| Sign-in | Refresh sent the expired access token, so every user was signed out after 15 minutes | Refresh and logout send only the cookie and the CSRF token |
| Sign-in | A stale CSRF cookie failed refresh/logout | One retry with a fresh CSRF cookie |
| Sign-in | A failed logout looked successful; a reload signed the old user back in | Logout must succeed, otherwise the user stays signed in and sees an error |
| Sign-in | Two tabs refreshing at once looked like token theft and ended the session | Tabs take turns through `navigator.locks` |
| Sign-in | Another account's cookie could be picked up by an open tab | Refresh for a different user reloads the page; a session generation stops stale retries |
| Sign-in | A failed or stalled first refresh left the app blank | Refresh has deadlines and always settles |
| Web app | `/import` returned 404 on reload when served by core-api | Added to the SPA routes |
| AI service | A malformed or non-P-256 `INTERNAL_JWT_PUBLIC_KEY` started "healthy" and rejected every call | Startup fails with a clear error |
| Images | Node 22 vs CI's Node 24; `; true` hid apt failures; `keys.local.env` could enter a build context | Node 24, strict apt chain, ignored in `.dockerignore` |
| core-api | Built an SQS client in `http` mode | Skipped |

## Smoke test (local, Render mode)

Passes: register two accounts, create a trip, Geoapify place search, add places, invite and join, live update
reaches the other member, optimize (preview READY) and apply, refresh with cookie + CSRF, refresh without CSRF refused,
logout. In the browser: sign-up, session kept across reload, `/import` direct load, trip page with map tiles (CSP ok).

## Before deploying (needs you)

- ~~The `ANTHROPIC_API_KEY` in `.env` was rejected (401).~~ Replaced 2026-12-15; use the new key in Render too.
- Generate fresh keys with `deploy/render/make-keys.sh` (the local `keys.local.env` is old: delete it after pasting).
- Memory: core-api idles at about 400 MB of Render's 512 MB. Watch for restarts under load; the next plan up fixes it.
- First page load after a cold start is slow (about 4 s locally at 0.5 CPU; Render free is 0.1 CPU).

Out of scope: Dependabot PRs (#14-#55), AWS apply, new features.

## Update 2026-12-15 (later)

The new `ANTHROPIC_API_KEY` works: the assistant streams real replies in Render mode.
Develop now also has UX rounds A and B wave 1 (see docs/UX_PLAN.md). Release PR #56 (develop -> main) follows develop,
so it now includes them: re-run the Render-mode smoke test before merging it.
