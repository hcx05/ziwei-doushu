import re, html, json, sys, unicodedata, csv, os
G5 = sys.argv[1]; OUT = sys.argv[2]
def slugify(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii','ignore').decode()
    s = re.sub(r'[^a-zA-Z0-9]+','-',s).strip('-').lower()
    return s
wd = {}
for row in csv.reader(open(os.path.join(G5,'data/db/wikidata/person/x/wd-g5-1.csv')), delimiter=';'):
    if row[0]=='G5': continue
    wd[row[0]] = row[1]
def coord(v):
    m = re.match(r'(\d+)\s*([NSEW])\s*(\d+)', v.replace(' ',' '))
    if not m: return None
    d = int(m.group(1)) + int(m.group(3))/60
    return -d if m.group(2) in 'SW' else d
recs = []; amb = 0; nowd = 0
for vol in range(1,7):
    t = html.unescape(re.sub(r'<[^>]+>','',open(os.path.join(G5,f'data/raw/gauq/lerrcp/902gdA{vol}y.html'),encoding='latin-1').read()))
    alpha = t.find('ALPHABETICAL ORDER')
    chron = {}
    for line in t[:alpha].splitlines():
        p = line.split('\t')
        if len(p) >= 14 and p[0].strip().isdigit() and len(p[0].strip())==4:
            try:
                y,mo,d = int(p[0]),int(p[1]),int(p[2]); h,mi = int(p[6]),int(p[7]); tz = int(p[9])
            except ValueError: continue
            chron.setdefault((y,mo,d),[]).append(dict(pro=p[3].strip(), cou=p[5].strip(), h=h, mi=mi, tz=-tz, lat=coord(p[10]), lon=coord(p[11]), city=p[13].strip()))
    names = {}
    for line in t[alpha:].splitlines():
        p = [x.strip() for x in line.split('\t')]
        if len(p) >= 4 and p[0].isdigit() and p[2].isdigit():
            names.setdefault((int(p[2]),int(p[1]),int(p[0])),[]).append(p[3])
    for k, rs in chron.items():
        ns = names.get(k, [])
        if len(rs) != 1 or len(ns) != 1: amb += 1; continue
        r = rs[0]; name = ns[0]
        slug = f"{slugify(name)}-{k[0]:04d}-{k[1]:02d}-{k[2]:02d}"
        q = wd.get(slug)
        if not q: nowd += 1; continue
        recs.append(dict(src=f'gauquelin-A{vol}', name=name, wd=q, date=f'{k[0]:04d}-{k[1]:02d}-{k[2]:02d}', time=f'{r["h"]:02d}:{r["mi"]:02d}', utc_offset=r['tz'], lon=r['lon'], lat=r['lat'], place=r['city'], country=r['cou'], pro=r['pro']))
print('gauquelin', len(recs), 'ambiguous', amb, 'no wikidata', nowd, file=sys.stderr)
json.dump(recs, open(OUT,'w'), ensure_ascii=False)
