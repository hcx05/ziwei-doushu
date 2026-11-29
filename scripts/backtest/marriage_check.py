"""收緊「第一次結婚」：查每人在 Wikidata 的所有配偶聲明（P26），不論起始日期精度。

只要有一條配偶聲明沒有起始日期（P580），或有比現有日期更早的婚姻（即使只到年級精度），
就無法確定現有日期是第一次結婚，從 events 移到 dropped（附原因），不再用於回測與出題。

用法：python3 scripts/backtest/marriage_check.py backtest/cases.json
（接在 combine.py 之後跑；需要連 query.wikidata.org）
"""
import json, sys, time, urllib.request, urllib.parse
path = sys.argv[1]
cases = json.load(open(path))
ids = sorted(c['id'] for c in cases if c['events'].get('first_marriage'))
Q = """SELECT ?p ?mar ?mp WHERE { VALUES ?p { %s }
 ?p p:P26 ?s . OPTIONAL { ?s pqv:P580 [wikibase:timeValue ?mar; wikibase:timePrecision ?mp] } }"""
spouses = {}
for i in range(0, len(ids), 200):
    q = Q % ' '.join('wd:' + x for x in ids[i:i + 200])
    req = urllib.request.Request('https://query.wikidata.org/sparql', data=urllib.parse.urlencode({'query': q, 'format': 'json'}).encode(),
        headers={'User-Agent': 'backtest-research/0.1 (offline evaluation script)', 'Accept': 'application/sparql-results+json'})
    for a in range(4):
        try:
            res = json.load(urllib.request.urlopen(req, timeout=90)); break
        except Exception as e:
            print('retry', e, file=sys.stderr); time.sleep(5 * (a + 1))
    else:
        sys.exit('Wikidata 查詢失敗')
    for b in res['results']['bindings']:
        spouses.setdefault(b['p']['value'].rsplit('/', 1)[1], []).append((b.get('mar', {}).get('value', '')[:10], int(b['mp']['value']) if 'mp' in b else None))
    time.sleep(1)
n = 0
for c in cases:
    fm = c['events'].get('first_marriage')
    if not fm: continue
    rs = spouses.get(c['id'], [])
    why = None
    if any(p is None for _, p in rs): why = '另有配偶聲明沒有結婚日期'
    elif any(d[:4] < fm[:4] for d, _ in rs): why = '另有更早的婚姻（年級精度）：' + min(d for d, _ in rs)[:4]
    if why:
        c.setdefault('dropped', {})['first_marriage'] = {'date': fm, 'why': why}
        del c['events']['first_marriage']; n += 1
json.dump(cases, open(path, 'w'), ensure_ascii=False, indent=0)
print('移除', n, '件；剩', sum(1 for c in cases if c['events'].get('first_marriage')), '件')
