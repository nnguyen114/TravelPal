# Lessons: faults we keep running into

Collected 2026-12-15 from the deploy-readiness loop and the UX rounds. Read this before starting a session.

## Before starting

| Fault | What happened | Do instead |
|---|---|---|
| Uncommitted junk in the tree | A stray `cla` typed before `package` in DiscoverController.java broke the build | `git status` + `git diff` first; revert obvious accidents before anything else |
| Red CI nobody saw | core-api CI was red on develop for 2+ weeks: path filters meant later pushes never re-ran it | Check every workflow: `gh run list --branch develop --workflow <name>.yml --limit 1` |
| Dead API keys | The Anthropic key returned 401; the app just said "assistant unavailable" | Exercise each AI feature through the app early; read the service logs for 401s |

## Bugs that hide from manual testing

| Fault | Why it hid | Do instead |
|---|---|---|
| Refresh sent the expired access token, so everyone was signed out after 15 minutes | A page reload has no token in memory, so refresh worked whenever someone tested by reloading | Test sessions with an expired token in memory, not only fresh loads |
| Refresh-token deadlock | Looked like a flaky test | Treat a flaky test as a bug until proven otherwise |
| Session edge cases (two tabs, account switch, failed logout, stalled refresh) | Each Codex round found the next one: 3 rounds for one feature | Design auth flows with a checklist up front: multi-tab, other account, network failure, timeout, delayed response |
| "Nothing changes until you apply" was false | The preview wrote AI hints on READY | Check every product promise against where the code writes |
| "Fit into days" moved stops that weren't selected | Tests only checked the easy case (an untouched unscheduled place) | Test that things outside the scope stay identical, before and after |
| Times disagreed with visit order | Reorder changes position, never start time | When two fields describe the same thing, decide which one wins and show it |
| Manually listed SPA routes | `/import` was added to the app but not to SpaController | Grep for every list that mirrors another list when adding a route |

## Tooling and environment

| Fault | Do instead |
|---|---|
| `DB_URL=""` still counts as set and overrides `DATABASE_URL` | Unset variables; empty is not unset |
| Smoke test grep missed "Sensō-ji" (macron) | Match loosely or parse JSON; don't grep for exact text in user data |
| A `pgrep -f "playwright test"` wait loop matched itself and never ended | Use `pgrep -x`, or wait on a PID |
| `; true` in a Dockerfile hid apt failures | Tolerate only the one step that may fail: `(cmd || true)` |
| Base image CVEs failed the Trivy image scan | Runtime stages run `apt-get upgrade` (all three images now do) |
| Machine load 25–30 with 4–5 agents running test suites, so tests timed out | At most 3 parallel agents that run tests; `--maxWorkers=3`; re-run the suites yourself after merging |

## Running the agent loop

| Fault | Do instead |
|---|---|
| The plan doc wasn't committed, so agents couldn't read it | Commit the plan before dispatching agents |
| Merge conflicts in hot files (TripPage.tsx, dialogs.tsx, CSS appended to the end of index.css, shared import lines) | Split big files first (done in B3); one owner per hot file per wave; component-scoped CSS files |
| Agents reported "tests pass" on a loaded machine, or skipped coverage | The manager runs all suites serially after each merge, before calling a round done |
| A fix needed a one-line edit in a file another agent owned | Send it to that file's owner (SendMessage), not a second editor |
| Codex adversarial reviews always find something | Cap rounds; verify each finding in the code; separate real highs from edge cases |
| Playwright E2E is slow and costly | Run it once at the end, when Codex and the manager both accept the work; quick targeted browser checks in between |
| Stale processes from agents (smoke stack, watch loops) | Stop what you started when a phase ends |
