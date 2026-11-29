"""合併 Gauquelin 出生資料與 Wikidata 事件日期，產出 backtest/cases.json。

用法：python3 scripts/backtest/combine.py g5.json wd.json backtest/cases.json
分組依 Wikidata ID 的雜湊固定：train 50%、valid 30%、sealed 20%。sealed 只在定期報告時看，不拿來挑規則。
"""
import hashlib, json, sys
g5, wd, out = sys.argv[1:4]
recs = json.load(open(g5)); w = json.load(open(wd))
cases = []
for r in recs:
    o = w.get(r['wd'])
    if not o or r['date'] not in o['dob'] or not o['g']: continue
    ev = {}
    if len(o['dod']) == 1: ev['death'] = o['dod'][0]
    kids = sorted(k for k in o['kid'] if k > r['date'])
    if kids: ev['first_child'] = kids[0]
    mars = sorted(m for m in o['mar'] if m > r['date'])
    if mars: ev['first_marriage'] = mars[0]
    if not ev: continue
    h = int(hashlib.sha256(r['wd'].encode()).hexdigest(), 16) % 10
    split = 'train' if h < 5 else 'valid' if h < 8 else 'sealed'
    cases.append(dict(id=r['wd'], name=r['name'], src=r['src'], date=r['date'], time=r['time'], utc_offset=r['utc_offset'],
                      lon=round(r['lon'], 4), lat=round(r['lat'], 4), place=r['place'], gender=o['g'], events=ev, split=split))
cases.sort(key=lambda c: c['id'])
json.dump(cases, open(out, 'w'), ensure_ascii=False, indent=0)
from collections import Counter
print(len(cases), Counter(c['split'] for c in cases), Counter(k for c in cases for k in c['events']))
