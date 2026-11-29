/**
 * 八字應期回測：與紫微同一套「真盤 vs 對照盤」方法，搬到八字 skill 的排盤引擎。
 *
 *   npx tsx scripts/backtest/bazi-backtest.ts extract --event death
 *   npx tsx scripts/backtest/bazi-backtest.ts try --event death --weights '{"歲運並臨":1}' [--split train,valid]
 *   npx tsx scripts/backtest/bazi-backtest.ts features --event death [--split train]
 *
 * 與紫微版的差別：
 * - 流年以立春換年（八字 skill 的口徑），真實年份也按立春標。
 * - 引擎只支援 1901 年以後出生，預設只取這些個案；設 BAZI_ALL_YEARS=1 則全取（引擎 allowAnyYear，回測專用）。
 * - 對照盤改成**錯日期盤**：同一人出生日期平移 ±3 到 ±28 天（時刻不變）。
 *   八字的錯時辰盤只換時柱，日柱、大運不變，多數規則會自己抵消，當不了對照。
 *   平移幾週，年齡與年柱大致不變，日柱、月柱、大運會換。
 * 特徵：流年、大運與原局四柱之間的干支關係（引擎 findRelations 的輸出，例「地支六沖:日柱+流年」），
 * 另加「天剋地沖:A+B」（同一對天干相沖且地支六沖）與「歲運並臨」（流年干支與大運相同）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { computeBazi } from '../../lib/systems/bazi/engine';
import { HIDDEN_STEMS, shiShen } from '../../lib/systems/bazi/constants';
import { jieqiEvents } from '../../lib/systems/qimen/engine';
import { parseBirthArgs } from '../skill/common';
import { evaluateWith, fmt, loadCases, windowFor, type Case, type CacheRow } from './ziwei-backtest';
import { makeScorer, type Features } from './ziwei-features';

export const DATE_SHIFTS = [0, -28, -23, -18, -13, -8, -3, 3, 8, 13, 18, 23];
const CACHE = 'backtest/cache';

const lichun = new Map<number, string>();
export function lichunYear(date: string): number {
  const y = Number(date.slice(0, 4));
  if (!lichun.has(y)) lichun.set(y, jieqiEvents(y, y).find(e => e.name === '立春' && e.time.startsWith(String(y)))!.time.slice(0, 10));
  return date >= lichun.get(y)! ? y : y - 1;
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function baziFor(c: Case, shift: number, year: number) {
  const { form } = parseBirthArgs({ date: shiftDate(c.date, shift), time: c.time, gender: c.gender,
    'utc-offset': String(c.utc_offset), longitude: String(c.lon) } as never);
  return computeBazi({
    year: Number(form.year), month: Number(form.month), day: Number(form.day),
    clock: { hour: Number(form.clockHour), minute: Number(form.clockMinute) },
    longitude: form.longitude, gender: form.gender, liunianYear: year, allowAnyYear: ALL_YEARS,
  });
}

export function baziYearFeatures(c: Case, shift: number, year: number): Features {
  const ch = baziFor(c, shift, year);
  const f: Features = {};
  const add = (k: string) => { f[k] = (f[k] ?? 0) + 1; };
  const ln = ch.liunian!;
  const pairKey = (m: string[]) => [...m].sort().join('+');
  const stemClash = new Set<string>(), branchClash = new Set<string>();
  for (const r of ln.relations) {
    const k = pairKey(r.members);
    add(`${r.kind}:${k}`);
    if (r.kind === '天干相沖') stemClash.add(k);
    if (r.kind === '地支六沖') branchClash.add(k);
  }
  for (const k of stemClash) if (branchClash.has(k)) add(`天剋地沖:${k}`);
  if (ln.daYun && ln.daYun.ganZhi === ln.ganZhi) add('歲運並臨');
  // 流年十神（干、支本氣）與六親星：《子平真詮》論妻子——男以財為妻、官殺為子；女以官殺為夫、食傷為子
  const dayStem = ch.pillars.find(p => p.key === 'day')!.stem;
  const gz = ln.ganZhi;
  const ss = [shiShen(dayStem, gz[0] as never), shiShen(dayStem, HIDDEN_STEMS[gz[1] as never][0])];
  ss.forEach((x, i) => add(`流年${i ? '支' : '干'}十神:${x}`));
  const male = c.gender === '男';
  const spouse = male ? ['正財', '偏財'] : ['正官', '七殺'];
  const child = male ? ['正官', '七殺'] : ['食神', '傷官'];
  if (ss.some(x => spouse.includes(x))) add('流年見配偶星');
  if (ss.some(x => child.includes(x))) add('流年見子女星');
  // 大運十神（干、支本氣）
  if (ln.daYun) {
    const dg = ln.daYun.ganZhi;
    const ds = [shiShen(dayStem, dg[0] as never), shiShen(dayStem, HIDDEN_STEMS[dg[1] as never][0])];
    const dSpouse = ds.some(x => spouse.includes(x)), dChild = ds.some(x => child.includes(x));
    if (dSpouse) add('大運見配偶星');
    if (dChild) add('大運見子女星');
    if (dSpouse || ss.some(x => spouse.includes(x))) add('歲運見配偶星');
    if (dChild || ss.some(x => child.includes(x))) add('歲運見子女星');
    if (dChild && ss.some(x => child.includes(x))) add('歲運同見子女星');
    if (dSpouse && ss.some(x => spouse.includes(x))) add('歲運同見配偶星');
  }
  return f;
}

/** BAZI_ALL_YEARS=1：含 1901 年以前出生（引擎 allowAnyYear，只在回測用），快取另存 bazi-<event>-all.json */
const ALL_YEARS = process.env.BAZI_ALL_YEARS === '1';
const TAG = ALL_YEARS ? '-all' : '';
const eligible = (c: Case, event: string) => !!c.events[event] && (ALL_YEARS || c.date >= '1901-03-01');

export function extract(event: string): CacheRow[] {
  const cases = loadCases().filter(c => eligible(c, event));
  const rows: CacheRow[] = [];
  let n = 0;
  for (const c of cases) {
    const truth = lichunYear(c.events[event]!);
    const years = windowFor(c, event, truth);
    const charts = DATE_SHIFTS.map(s => years.map(y => baziYearFeatures(c, s, y)));
    rows.push({ id: c.id, split: c.split, truth, years, charts });
    if (++n % 100 === 0) process.stderr.write(`  ${n}/${cases.length}\n`);
  }
  if (!existsSync(CACHE)) mkdirSync(CACHE, { recursive: true });
  writeFileSync(`${CACHE}/bazi-${event}${TAG}.json`, JSON.stringify(rows));
  return rows;
}

function load(event: string): CacheRow[] {
  const p = `${CACHE}/bazi-${event}${TAG}.json`;
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : extract(event);
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const arg = (k: string) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
  const event = arg('event') ?? 'death';
  const splits = (arg('split') ?? 'train,valid').split(',');
  if (cmd === 'extract') { console.log(`已快取 ${extract(event).length} 個個案（八字 ${event}）`); return; }
  const rows = load(event);
  if (cmd === 'try') {
    const sc = makeScorer(JSON.parse(arg('weights')!));
    for (const s of splits) console.log(`${s.padEnd(6)} ${fmt(evaluateWith(rows.filter(r => r.split === s), sc))}`);
  } else if (cmd === 'features') {
    const r = rows.filter(x => splits.includes(x.split));
    const keys = new Map<string, number>();
    for (const x of r) for (const y of x.charts[0]) for (const k of Object.keys(y)) keys.set(k, (keys.get(k) ?? 0) + 1);
    const out = [...keys].filter(([, n]) => n >= 30).map(([k]) => {
      const m = evaluateWith(r, makeScorer({ [k]: 1 }));
      return { k, d: m.delta, se: m.se };
    }).sort((a, b) => b.d / b.se - a.d / a.se);
    for (const o of out.slice(0, Number(arg('top') ?? 15))) console.log(`${o.k.padEnd(24)} 差 ${(o.d * 100).toFixed(1)}±${(o.se * 100).toFixed(1)}`);
  }
}
if (process.argv[1]?.endsWith('bazi-backtest.ts')) main();
