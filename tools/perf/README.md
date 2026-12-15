# Speed tools (GJ Leave)

Serve the app: `cd docs && python3 -m http.server 8766` (and an older copy on 8790 for before/after:
`git archive <old commit> docs | tar -x -C /tmp/old && cd /tmp/old/docs && python3 -m http.server 8790`).

- `real.py` — real-world speed: the demo server is slowed to the real Apps Script round trip (1.6 s per call).
  Prints tap-to-screen times per tab, first visit and again, for staff (pooja) and manager (aakash), before (8790) vs after (8766).
- `measure.py` + `ab.py` — CPU-bound check: 4x slowed CPU, LCP / CLS / INP / tab times / JS+CSS size, live vs beta in turns
  (`RUNS=7 python3 ab.py`). Camera timing needs a fake camera file: `ffmpeg -f lavfi -i testsrc=size=640x480:rate=15 -t 5 -pix_fmt yuv420p /tmp/gj-fake-cam.y4m`.
- `prof.py` — CPU profile of one tab tap (top functions), to find what is slow.
Real server timing: every response carries `_t` (server ms, sheet reads); the round trip to Apps Script itself is about 1.5–1.8 s.
- `serve.js` + `open.py` — opening the app again while signed in, on a phone network (300 ms per file, 1.6 s server):
  `node tools/perf/serve.js /tmp/old/docs 8790` and `node tools/perf/serve.js docs 8766`, then `python3 tools/perf/open.py`
  (first paint of Today, fresh Today, number of files asked from the network).
