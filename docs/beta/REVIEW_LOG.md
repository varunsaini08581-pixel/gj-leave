# GJ Leave & Attendance – redesign (beta) review log

Test link: `https://varunsaini08581-pixel.github.io/gj-leave/beta/` (demo: add `?demo=1`).
The live app (`/gj-leave/`) is untouched. Beta goes live only after the owner says yes.

## What was not changed (the absolute rule)
- No business rule, API contract, schema, permission, PIN / phone approval, notification or validation was changed.
- Every server call from the phone is the same call with the same arguments as before (Today, check-in / check-out with
  photo, late / early, going out, apply / edit / cancel leave, approvals, all 22 manager / owner screens).
- Owner-only screens stay owner-only (marked "Owner" in the menu; the server still refuses others).
- One addition, approved by the owner on 9 Dec 2026 ("Sabko sabka"): a **read-only** server action `progress`
  (levels, XP, streaks, badges). It reads existing attendance only and writes nothing (test: "progress changes nothing").
  Others see only name, level, XP, streak and badge names – never leave, violations, minutes or pay (test).

## Automated checks
- `npm test`: 498 tests, 0 failing (487 earlier + 10 progress tests + 1 suite that re-runs the phone-app
  tests of the live app – rounds 2, 4, 6 – against `docs/beta/app.js`: 66 tests, all pass).
- Playwright passes (demo mode, phone size 390×844) with zero console errors:
  staff, Aakash and Varun on every tab; all 24 menu screens for Varun; the full flow
  late/early request → leave apply → check-in with camera → going out → Aakash approvals.

## Review rounds
| # | What was checked | Found | Fixed |
|---|------------------|-------|-------|
| 1 | Staff screens (Today, Apply, My month, More) at phone size | Apply: "Last day" box ran outside the card; owner chip broke as "Owne r" | Grid boxes may shrink; chips never wrap |
| 2 | Full staff flow, then Aakash approvals | Check-out button on the dark card was hard to see | White outline button on the dark card |
| 3 | Shop-today board (Aakash / Varun) | "Out / not in" also counted the late people (double count) | Counts only "Not in yet" and "Out right now" |
| 4 | All 24 menu screens (Varun) | Calendar: a Sunday row printed one letter per line; Grace table "per month" cut | Row title keeps its width, red chip may wrap; wider box |
| 5 | Progress rules (tests first) | Roster Sundays were not seen for the person asking (wrong record used) | Reads the person's own record from People |
| 6 | Privacy of progress | — | Test: team rows carry exactly name, level, XP, streak, badges |
| 7 | Demo mode | Server and phone both used the name `GJProgress` in the same page | Server part renamed `GJProgressSrv` |
| 8 | Speed: More tab (30 icons) | Each icon was parsed from text every time | Each icon parsed once, then copied |
| 9 | Speed: loading and paint | Placeholder shimmer painted even for quick screens; blurred tab bar; SVG rings | Placeholder only after 250 ms; no blur; CSS rings |
| 10 | Speed: Apply opened slower | First date box of a session builds the date picker (about 28 ms on a slow phone) | Built once while the phone is idle after Today |
| 11 | Speed: first screen | Camera, manager and progress code loaded before the sign-in screen | Loaded in the background after it is shown, always before the first screen after sign-in |
| 12 | Team progress list | Badge names made each row very tall | Badge icons + count |
| 13 | Fake-browser tests on beta | Button icons and the idle warm-up used browser functions the test page lacks | Guarded; all 66 phone-app tests pass on beta |

## Speed (demo mode, CPU slowed 4×, phone size, median of 9 runs, live vs beta in turns)
See `PERF.md` (numbers and method). In real use every screen waits for the Apps Script server (about 1–2 s);
beta adds no server call to Today, keeps the progress card out of Today's way (filled when the phone is idle,
kept 5 minutes), and opens **My month instantly** from a copy fetched while Today is idle (the fresh copy replaces it
at once; any change made from the phone clears the copy).

## Before going live (needs the owner)
1. Owner tries the beta link and says yes.
2. Deploy the server (new version, adds only the read-only `progress` action). Until then the beta works fully
   and simply hides the progress card.
3. Copy `docs/beta/*` over `docs/` (except `REVIEW_LOG.md`, `PERF.md`, and fix the demo path `../mock-server.js`).
