"""收緊「第一個孩子」：查每人在 Wikidata 的所有子女（P40），不論出生日精度。

只要有一個子女沒有出生日（P569），或有子女的出生日只到年／月級、且年份不晚於現有日期
（可能更早出生），就無法確定現有日期是第一個孩子，從 events 移到 dropped（附原因）。

用法：python3 scripts/backtest/child_check.py backtest/cases.json
（接在 combine.py 之後跑；需要連 query.wikidata.org）
"""
import json, sys, time, urllib.request, urllib.parse
path = sys.argv[1]
cases = json.load(open(path))
ids = sorted(c['id'] for c in cases if c['events'].get('first_child'))
Q = """SELECT ?p ?c ?dob ?pr WHERE { VALUES ?p { %s }
 ?p wdt:P40 ?c . OPTIONAL { ?c p:P569/psv:P569 [wikibase:timeValue ?dob; wikibase:timePrecision ?pr] } }"""
kids = {}
for i in range(0, len(ids), 150):
    q = Q % ' '.join('wd:' + x for x in ids[i:i + 150])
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
        p = b['p']['value'].rsplit('/', 1)[1]; c = b['c']['value'].rsplit('/', 1)[1]
        kids.setdefault(p, {}).setdefault(c, []).append((b.get('dob', {}).get('value', '')[:10], int(b['pr']['value']) if 'pr' in b else None))
    time.sleep(1)
n = 0
for c in cases:
    fc = c['events'].get('first_child')
    if not fc: continue
    why = None
    for kid, dobs in kids.get(c['id'], {}).items():
        if all(p is None for _, p in dobs): why = '另有子女沒有出生日'; break
        best = max(dobs, key=lambda x: x[1] or 0)
        if best[1] < 11 and best[0][:4] <= fc[:4]: why = f'另有子女出生日只到年／月級（{best[0][:4]}），可能更早'; break
    if why:
        c.setdefault('dropped', {})['first_child'] = {'date': fc, 'why': why}
        del c['events']['first_child']; n += 1
json.dump(cases, open(path, 'w'), ensure_ascii=False, indent=0)
print('移除', n, '件；剩', sum(1 for c in cases if c['events'].get('first_child')), '件')
