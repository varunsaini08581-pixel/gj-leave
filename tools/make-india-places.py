"""Builds docs/india-places.json: state -> {districts, towns} from two npm datasets (india-state-district 1.0.5,
country-state-city 3.2.1). Run: python3 -I tools/make-india-places.py <folder with the unpacked packages>"""
import json, sys, re
base = sys.argv[1]
isd = json.load(open(base + '/india-state-district-1.0.5/package/dist/data/data.json'))
cities = json.load(open(base + '/country-state-city-3.2.1/package/lib/assets/city.json'))
states = [s for s in json.load(open(base + '/country-state-city-3.2.1/package/lib/assets/state.json')) if s['countryCode'] == 'IN']
towns = {}
for c in cities:
    if c[1] == 'IN': towns.setdefault(c[2], []).append(c[0])
def norm(x): return re.sub(r'[^a-z]', '', x.lower())
out = {}
used = set()
for s in sorted(states, key=lambda s: s['name']):
    t = [x for x in towns.get(s['isoCode'], []) if not x.endswith(' District')]
    tn = {norm(x) for x in t}
    best, score = None, 0
    for code, ds in isd.items():
        if code in used: continue
        sc = sum(1 for d in ds if norm(d) in tn) + (5 if code == s['isoCode'] else 0)
        if sc > score: best, score = code, sc
    ds = isd.get(best, []) if best else []
    if best: used.add(best)
    out[s['name']] = {'districts': sorted(set(ds)), 'towns': sorted(set(t) - set(ds))}
json.dump(out, open(sys.argv[2] if len(sys.argv) > 2 else 'india-places.json', 'w'), ensure_ascii=False, separators=(',', ':'))
for k, v in out.items(): print(k, len(v['districts']), len(v['towns']))
