import json, sys, time, urllib.request, urllib.parse
IN, OUT = sys.argv[1], sys.argv[2]
recs = json.load(open(IN)); ids = sorted({r['wd'] for r in recs})
Q = """SELECT ?p ?g ?dob ?dod ?mar ?kid WHERE {
 VALUES ?p { %s }
 OPTIONAL { ?p wdt:P21 ?g }
 OPTIONAL { ?p p:P569/psv:P569 [wikibase:timeValue ?dob; wikibase:timePrecision ?dp] FILTER(?dp>=11) }
 OPTIONAL { ?p p:P570/psv:P570 [wikibase:timeValue ?dod; wikibase:timePrecision ?ddp] FILTER(?ddp>=11) }
 OPTIONAL { ?p p:P26 ?s . ?s pqv:P580 [wikibase:timeValue ?mar; wikibase:timePrecision ?mp] FILTER(?mp>=10) }
 OPTIONAL { ?p wdt:P40 ?c . ?c p:P569/psv:P569 [wikibase:timeValue ?kid; wikibase:timePrecision ?kp] FILTER(?kp>=11) }
}"""
out = {}
for i in range(0, len(ids), 200):
    chunk = ids[i:i+200]
    q = Q % ' '.join('wd:'+x for x in chunk)
    req = urllib.request.Request('https://query.wikidata.org/sparql', data=urllib.parse.urlencode({'query': q, 'format': 'json'}).encode(),
        headers={'User-Agent': 'backtest-research/0.1 (offline evaluation script)', 'Accept': 'application/sparql-results+json'})
    for attempt in range(4):
        try:
            res = json.load(urllib.request.urlopen(req, timeout=90)); break
        except Exception as e:
            print('retry', i, e, file=sys.stderr); time.sleep(5 * (attempt + 1))
    else: continue
    for b in res['results']['bindings']:
        q = b['p']['value'].rsplit('/',1)[1]; o = out.setdefault(q, {'g': None, 'dob': set(), 'dod': set(), 'mar': set(), 'kid': set()})
        if 'g' in b: o['g'] = {'Q6581097':'男','Q6581072':'女'}.get(b['g']['value'].rsplit('/',1)[1])
        for k in ('dob','dod','mar','kid'):
            if k in b: o[k].add(b[k]['value'][:10])
    print(i, len(out), file=sys.stderr); time.sleep(1)
json.dump({k: {kk: (sorted(v) if isinstance(v, set) else v) for kk, v in o.items()} for k, o in out.items()}, open(OUT,'w'))
