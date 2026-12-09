# Speed: live app vs beta

Method: Playwright, Chromium, phone size 390×844, CPU slowed 4× (a cheap phone), demo mode (`?demo=1&noseed=1`,
same sample data for both), runs taken in turns live/beta, median. "Tabs" = tap to finished screen, after
1.2 s on the previous screen. Script: `gjtrain/perf/measure.py`, `ab.py`.

| Measure | Live | Beta (run A, 9 runs) | Beta (run B, 7 runs, idle work off) |
|---|---|---|---|
| Sign-in screen ready (ms) | 367 / 346 | 427 | 376 |
| Today after sign-in (ms) | 136 / 160 | 154 | 216 |
| Camera ready (ms) | 96 / 121 | 128 | 118 |
| LCP (ms) | 240 / 244 | 276 | 264 |
| CLS | 0 | 0 | 0 |
| INP (ms) | 88 / 104 | 88 | 88 |
| Apply / My month / More / Today tab (ms) | 86 / 78 / 65 / 66 | 93 / 98 / 96 / 79 | 145 / 127 / 88 / 77 |
| JS loaded (KB, before gzip) | 123 | 162 (85 before sign-in) | 162 |
| CSS (KB, before gzip) | 6 | 25 | 25 |

Reading it honestly:
- On the slowed CPU the beta draws its screens about 10–60 ms later than the live app (more design on screen).
  Run-to-run noise is of the same size (the same live screen measured 136 and 160 ms). Not visible to a person,
  but it is **not** "equal or faster" on this test.
- What a person waits for in real use is the server (Apps Script, about 1–2 s per screen). There the beta is faster:
  My month opens at once (fetched while Today is idle), the progress card never delays Today, a quick screen shows
  no "Loading…" flash, and nothing extra is asked of the server before Today is shown.
- Speed work done: icons parsed once, placeholder only after 250 ms, no blur, CSS rings instead of SVG,
  date picker warmed up while idle, camera / manager / progress code loaded after the sign-in screen is shown.
