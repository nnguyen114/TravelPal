# UX plan (Dec 2026)

Sources: Codex UI/UX audit (12 tickets TP-01..TP-12), Sonnet E2E run (Playwright, 79 screenshots, desktop + 390px), manager review of screenshots.
Principle: make the loop *add a place → rearrange → preview optimize → apply → see what moved → undo* feel exceptional.
Calm workspace, expressive landing (landing stays as approved). Motion only to explain a change. No new runtime deps.
Avoid AI-app clichés: sparkle icons, shiny button sweeps, floating chat capsule, pill soup, chat-bubble-first layouts, emoji icons.

## Round A — trust and correctness

| Id | Owner files | Change | Done when |
|---|---|---|---|
| A1 | `pages/OptimizePage.tsx`, `optimize.tsx`, `ai-service/app/optimizer.py` | Changes-first diff (`diffPlan`): per stop previous → proposed day/time, counts, Changes / Full itinerary views; Apply gated on complete fresh data + one pending action; a place without coordinates is never scheduled silently and is counted in "Needs review"; sticky action bar never covers content; drop the progress ring and KPI pills | Reviewer sees what moved and from where; counts agree with lists |
| A2 | `trip.ts`, `entries.tsx`, day rendering in `pages/TripPage.tsx` | Times follow visit order (no 09:54 above 08:30); free time accounts for entries and untimed stops, says "N places need a time" instead of a false gap; entries and stops in one chronological day | No contradictory times or free-time claims |
| A3 | `dialogs.tsx`, `live.ts`, `pages/Suggestions.tsx`, core-api `DestinationService/Controller` (reorder) | Versioned delete + Save/Remove pending guard + conflict recovery; reorder carries expected order, server returns 409 on mismatch; open proposal refreshes live; adding without a day stays unscheduled | Stale edits can't overwrite or delete newer work |
| A4 | new `cities.tsx`, header hook in `pages/TripPage.tsx` | Manage cities dialog (add/edit/date range/lock) on existing endpoints; place search biased to the selected day's city | Tokyo trip becomes Tokyo–Kyoto without import |

## Round B — core interaction and visual language

| Id | Owner files | Change |
|---|---|---|
| B1 | new `motion.ts`, reorder in `pages/TripPage.tsx` | Optimistic reorder with FLIP animation, rollback + inline error, focus kept, live-region announcement; "Move to day…" action; after Apply, changed rows highlighted ("Moved from Day 3") |
| B2 | `map/TripMap.tsx` | Persistent markers by id; selection never resets camera; day switch frames the day; one-shot dotted route reveal on day switch; Recenter; map failure leaves itinerary usable |
| B3 | `index.css`, `icons.tsx`, `assistant.tsx`, `art.tsx`, day colors in `trip.ts` | Workspace visual layer: remove sheen/sparkles/rocking, metadata as text with middots, badges only for status; Assistant as a toolbar action + full-width structured replies (not floating capsule, not bubbles); SVG icons instead of emoji; accessible marker colors and focus ring; shared reduced-motion |
| B4 | place search in `dialogs.tsx` (after A3), `discover.tsx` | Combobox: stale results cleared, arrow keys/Escape; clear "Add to Day N" vs "Save as idea"; per-result pending/error/retry; progress copy for 10–20 s AI waits |

## Round C — mobile, states, and flow continuity

| Id | Change |
|---|---|
| C1 | Mobile trip layout: collapsible map + compact day switcher, scrollable tabs, bottom action bar (Add · Optimize · Ask) instead of a floating button, compact stop actions, safe areas |
| C2 | Loading/empty/error states: trip shell while loading, partial failures keep content, empty trip offers Paste / Add / Import, filter-aware empties, invite expired vs offline |
| C3 | Continuity: View Transitions dashboard ↔ trip (feature-detected), shared action toast with Undo where the server returns the event id, Cmd/Ctrl+K command menu for trip actions |

## Each round

Manager plans the round (features + UX/UI) → Codex audits the plan → Sonnet agents in worktrees (disjoint files) → manager reviews diffs and merges → unit suites → Codex adversarial review → fixes. Cap: one fix pass per round.
Playwright E2E (with screenshots) runs once at the end, when Codex and the manager both accept the fixes; not every round.

Deferred: drag between days, live presence, route animation beyond one reveal.
