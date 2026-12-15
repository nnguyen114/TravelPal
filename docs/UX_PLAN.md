# UX plan (Dec 2026)

Sources: Codex UI/UX audit (12 tickets TP-01..TP-12), Sonnet E2E run (Playwright, 79 screenshots, desktop + 390px), manager review of screenshots.
Principle: make the loop *add a place → rearrange → preview optimize → apply → see what moved → undo* feel exceptional.
Calm workspace, expressive landing (landing stays as approved). Motion only to explain a change. No new runtime deps.
Avoid AI-app clichés: sparkle icons, shiny button sweeps, floating chat capsule, pill soup, chat-bubble-first layouts, emoji icons.

## Status (end of 2026-12-15)

- **Round A:** done and merged (A1 to A4), plus a fix pass for Codex's 2 high / 4 medium findings.
- **Round B wave 1:** done and merged.
  - B1: the optimizer keeps stops outside the selection fixed, holds and flags unlocated stops, and flags overlapping locks.
  - B2: the preview is read-only, and hints are saved on Apply (undoable).
  - B3: TripPage is split into TripHeader, DayCard, DestinationsTab and TripQueries. Mobile gets a plain-text header, scrollable tabs, a map toggle, an Assistant toolbar button and compact rows.
  - B4: the map is stable.
- **Suites:** all green after the merge (frontend 144 tests, 96% lines / 87% branches; ai-service; core-api).
- **Not done yet:** a browser check at 390px of the B3 mobile CSS, and the Codex review of wave 1 (see "Next session").

### Next session, in order
1. Run Codex's review of wave 1 (`adversarial-review --base ee5f8ab`); today's run was stopped at session end. Fix its findings.
2. Do a quick browser check at 390px and 1280px: trip page, optimize review, map toggle.
3. Round B wave 2: B5 PlaceSearch, B6 discovery, B7 import, B8 proposal times.
4. Leftovers from B3:
   - The Assistant button only shows on the Main Trip and Destinations tabs.
   - `AskAiButton` in `assistant.tsx` is unused; delete it.
   - The `.btn-primary` sheen and the pink Suggestions badge go in C7.
5. Round C, then one Playwright E2E run at the end, then a release PR.

## Round A — trust and correctness

| Id | Owner files | Change | Done when |
|---|---|---|---|
| A1 | `pages/OptimizePage.tsx`, `optimize.tsx`, `ai-service/app/optimizer.py` | Changes-first diff (`diffPlan`): per stop previous → proposed day/time, counts, Changes / Full itinerary views; Apply gated on complete fresh data + one pending action; a place without coordinates is never scheduled silently and is counted in "Needs review"; sticky action bar never covers content; drop the progress ring and KPI pills | Reviewer sees what moved and from where; counts agree with lists |
| A2 | `trip.ts`, `entries.tsx`, day rendering in `pages/TripPage.tsx` | Times follow visit order (no 09:54 above 08:30); free time accounts for entries and untimed stops, says "N places need a time" instead of a false gap; entries and stops in one chronological day | No contradictory times or free-time claims |
| A3 | `dialogs.tsx`, `live.ts`, `pages/Suggestions.tsx`, core-api `DestinationService/Controller` (reorder) | Versioned delete + Save/Remove pending guard + conflict recovery; reorder carries expected order, server returns 409 on mismatch; open proposal refreshes live; adding without a day stays unscheduled | Stale edits can't overwrite or delete newer work |
| A4 | new `cities.tsx`, header hook in `pages/TripPage.tsx` | Manage cities dialog (add/edit/date range/lock) on existing endpoints; place search biased to the selected day's city | Tokyo trip becomes Tokyo–Kyoto without import |

## Round B — dependable scheduling and a usable phone (Codex-audited)

Wave 1 (after A merges): B1 optimizer keeps out-of-selection stops exactly (day, time, order) and flags overlapping fixed anchors (`optimizer.py`) ·
B2 preview is read-only: AI hints persist only on Apply, Discard leaves destinations untouched (`OptimizeService`, `DestinationService/Repository`) ·
B3 split `TripPage.tsx` into TripHeader / DayCard / DestinationsTab / TripQueries, mobile fixes (Ask in header toolbar, tabs reachable, avatar aligned, map collapse, no overlap at 320/390), numeric address subtitle ("16") fixed (`TripPage.tsx`, `index.css`, new files) ·
B4 stable map: markers by id, camera kept on selection, Recenter, local failure state (`map/TripMap.tsx`).

Wave 2: B5 PlaceSearch combobox extracted (keyboard, stale results cleared, "Map location found" for coordinate-only links) (`dialogs.tsx`, `PlaceSearch.tsx`) ·
B6 discovery: per-result pending/error/retry, explicit Add to Day N / Save as idea / Not interested, long-wait status (`discover.tsx`) ·
B7 import: streamed status, explicit choice for ambiguous matches, "keep as idea" really unschedules (`ImportPage.tsx`, `importer.py`) ·
B8 proposals keep a moved stop's time and show old → new (`Suggestions.tsx`, `ProposalService`).

Gate: no unintended schedule changes, no pre-Apply writes, nothing hidden at 390px, no ambiguous default scheduling, no duplicate actions.
Manager does a short targeted browser check (phone width, map, optimize) after B; full Playwright only at the end.

## Round C — complete the loop, make it feel alive

C1 optimizer respects imported entries (flights, meals) and flags unverified hours · C2 optimistic reorder with expected order + FLIP animation, focus kept, announced ·
C3 Apply returns its event id → one notice "Applied 6 changes · Review · Undo" (exact-event undo) · C4 assistant replies as structured rows (no bubbles/sparkles) with hand-off to personalized discovery ·
C5 pick specific places for "Fit into days" (SELECTION) + filter-aware empties · C6 resilient trip/invite states (keep content on refetch errors, Retry, offline vs expired) ·
C7 calm workspace primitives: no sheen/rocking/emoji, text metadata, status-only badges, contrast-safe markers, focus ring, reduced motion; View Transition dashboard ↔ trip (feature-detected) ·
C8 city date conflicts rejected server-side, unassigned dates shown before optimizing.

Cut: command menu, animated route reveal. After C (later): reviewed AI city allocation, per-place confirmation in chat bulk add, restore beyond single events, verified opening hours.

## Each round

Manager plans the round (features + UX/UI) → Codex audits the plan → Sonnet agents in worktrees (disjoint files) → manager reviews diffs and merges → unit suites → Codex adversarial review → fixes. Cap: one fix pass per round.
Playwright E2E (with screenshots) runs once at the end, when Codex and the manager both accept the fixes; not every round.

Deferred: drag between days, live presence, route animation beyond one reveal.
