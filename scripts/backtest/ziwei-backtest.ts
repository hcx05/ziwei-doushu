/**
 * 紫微應期回測（確定性，不呼叫模型）。
 *
 *   npx tsx scripts/backtest/ziwei-backtest.ts extract --event death        先算特徵快取（約 1–2 分鐘）
 *   npx tsx scripts/backtest/ziwei-backtest.ts eval --rules backtest/rules/ziwei-death.json [--split train|valid|sealed]
 *   npx tsx scripts/backtest/ziwei-backtest.ts features --event death --split train   各特徵單獨的分辨力（檢討用）
 *
 * 題目：已知某人在某 12 年之間發生某事（真實年份在窗口中的位置隨機、以 ID 雜湊固定），
 * 用規則替這 12 年打分排序，看真實年份排第幾。
 *   - 百分位：真實年份勝過幾成年份（同分各算一半）；亂猜期望 0.5。
 *   - 前三命中：真實年份落在分數前三（同分按比例計）；亂猜期望 3/12 = 0.25。
 * 對照組：同一個人、同一天，換成其他 11 個時辰排盤，用同一套規則打分。
 *   真盤只有在明顯勝過「錯時辰盤」時，才代表規則抓到了跟這張盤有關的東西，
 *   而不是只抓到流年干支、年齡這類對誰都一樣的規律。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { generateChart } from '../../lib/systems/ziwei/algorithm';
import { formToBirthInfo } from '../../lib/systems/ziwei/share';
import { solarToLunar } from '../../lib/systems/ziwei/liuyue';
import { SI_HUA_TABLE } from '../../lib/systems/ziwei/constants';

/**
 * 四化表的流派變體：環境變數 ZIWEI_SIHUA_VARIANT，例 {"6":["太陽","武曲","天同","太陰"]}（庚年科忌互換）。
 * 只改流年、大限四化用的表；快取檔名加上 ZIWEI_VARIANT_TAG，與預設口徑分開。
 */
const VARIANT = process.env.ZIWEI_SIHUA_VARIANT;
if (VARIANT) Object.assign(SI_HUA_TABLE, JSON.parse(VARIANT));
const TAG = process.env.ZIWEI_VARIANT_TAG ? `-${process.env.ZIWEI_VARIANT_TAG}` : '';
import { parseBirthArgs } from '../skill/common';
import { makeScorer, yearFeatures, type Features } from './ziwei-features';

export interface Case {
  id: string; name: string; date: string; time: string; utc_offset: number; lon: number; gender: '男' | '女';
  events: Partial<Record<string, string>>; split: 'train' | 'valid' | 'sealed';
  /** 存疑而移出的事件（marriage_check.py），不用於回測 */
  dropped?: Partial<Record<string, { date: string; why: string }>>;
}
export interface Rules { event: string; palaces: string[]; weights: Record<string, number>; note?: string }

export const WINDOW = 12;
const CACHE_DIR = 'backtest/cache';
/** 每類事件快取哪些宮的特徵（快取太大會塞爆磁碟，只取傳統上與該事相關的宮） */
export const EVENT_PALACES: Record<string, string[]> = {
  death: ['命宮', '疾厄', '遷移', '父母', '福德', '田宅'],
  first_child: ['子女', '命宮', '夫妻', '田宅', '福德'],
  first_marriage: ['夫妻', '命宮', '官祿', '福德', '遷移'],
};

export function loadCases(): Case[] {
  return JSON.parse(readFileSync('backtest/cases.json', 'utf8'));
}

function hashInt(s: string): number {
  return parseInt(createHash('sha256').update(s).digest('hex').slice(0, 8), 16);
}

/** 真實事件的農曆年（流年以農曆年計） */
export function eventLunarYear(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return solarToLunar(y, m, d).year;
}

export function windowFor(c: Case, event: string, year: number): number[] {
  const offset = hashInt(`${c.id}:${event}`) % WINDOW;
  return Array.from({ length: WINDOW }, (_, i) => year - offset + i);
}

/** 時辰平移：hourShift=0 為真盤，1–11 為錯時辰盤（同一天，時鐘加 2×k 小時取模） */
export function chartFor(c: Case, hourShift: number) {
  const [h, m] = c.time.split(':').map(Number);
  const hh = (h + 2 * hourShift) % 24;
  const args = { date: c.date, time: `${String(hh).padStart(2, '0')}:${String(m).padStart(2, '0')}`, gender: c.gender,
    'utc-offset': String(c.utc_offset), longitude: String(c.lon) };
  const { form } = parseBirthArgs(args as never);
  return generateChart(formToBirthInfo(form));
}

/** 快取：每個個案 × 12 張盤（真盤＋11 錯時辰）× 12 年的特徵 */
export interface CacheRow { id: string; split: Case['split']; truth: number; years: number[]; charts: Features[][] }
interface PackedRow { id: string; split: Case['split']; truth: number; years: number[]; charts: number[][][] }

export function extract(event: string, limit?: number): CacheRow[] {
  const cases = loadCases().filter(c => c.events[event]).slice(0, limit);
  const dict: string[] = []; const idx = new Map<string, number>();
  const code = (k: string) => { let i = idx.get(k); if (i === undefined) { i = dict.length; dict.push(k); idx.set(k, i); } return i; };
  const packed: PackedRow[] = [];
  let n = 0;
  for (const c of cases) {
    const truth = eventLunarYear(c.events[event]!);
    const years = windowFor(c, event, truth);
    const charts: number[][][] = [];
    for (let k = 0; k < 12; k++) {
      const chart = chartFor(c, k);
      charts.push(years.map(y => Object.entries(yearFeatures(chart, y, EVENT_PALACES[event])).flatMap(([key, v]) => Array(v).fill(code(key)))));
    }
    packed.push({ id: c.id, split: c.split, truth, years, charts });
    if (++n % 200 === 0) process.stderr.write(`  ${n}/${cases.length}\n`);
  }
  if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(`${CACHE_DIR}/ziwei-${event}${TAG}.json`, JSON.stringify({ dict, rows: packed }));
  return unpack({ dict, rows: packed });
}

function unpack(data: { dict: string[]; rows: PackedRow[] }): CacheRow[] {
  return data.rows.map(r => ({ ...r, charts: r.charts.map(ch => ch.map(ids => {
    const f: Features = {}; for (const i of ids) f[data.dict[i]] = (f[data.dict[i]] ?? 0) + 1; return f;
  })) }));
}

export function loadCache(event: string): CacheRow[] {
  const p = `${CACHE_DIR}/ziwei-${event}${TAG}.json`;
  return existsSync(p) ? unpack(JSON.parse(readFileSync(p, 'utf8'))) : extract(event);
}

/** 只留規則指定宮位的特徵 */
function restrict(f: Features, palaces: string[]): Features {
  const out: Features = {};
  for (const [k, v] of Object.entries(f)) if (palaces.some(p => k.endsWith(p))) out[k] = v;
  return out;
}

/** 一張盤在窗口內的成績：百分位與前三命中期望值 */
export function rankOf(scores: number[], truthIdx: number): { pct: number; top3: number } {
  const t = scores[truthIdx];
  let below = 0, equal = 0, above = 0;
  scores.forEach((s, i) => { if (i === truthIdx) return; if (s < t) below++; else if (s === t) equal++; else above++; });
  const pct = (below + equal / 2) / (scores.length - 1);
  // 前三命中：同分者隨機排，真實年份排進前三的機率
  const slots = 3 - above;
  const top3 = slots <= 0 ? 0 : Math.min(1, slots / (equal + 1));
  return { pct, top3 };
}

export interface Metrics { n: number; pct: number; top3: number; nullPct: number; nullTop3: number; delta: number; se: number; deltaTop3: number; seTop3: number }

export function evaluate(rows: CacheRow[], rules: Rules): Metrics {
  const sc = makeScorer(rules.weights);
  return evaluateWith(rows, f => sc(restrict(f, rules.palaces)));
}

/** 任意計分函式（每年的特徵 → 分數）的成績：真盤 vs 11 張錯時辰盤 */
export function evaluateWith(rows: CacheRow[], score: (f: Features) => number): Metrics {
  const d: number[] = [], d3: number[] = [];
  let pct = 0, top3 = 0, nPct = 0, nTop3 = 0;
  for (const r of rows) {
    const ti = r.years.indexOf(r.truth);
    const res = r.charts.map(ch => rankOf(ch.map(score), ti));
    const nul = res.slice(1);
    const np = nul.reduce((s, x) => s + x.pct, 0) / nul.length;
    const n3 = nul.reduce((s, x) => s + x.top3, 0) / nul.length;
    pct += res[0].pct; top3 += res[0].top3; nPct += np; nTop3 += n3;
    d.push(res[0].pct - np); d3.push(res[0].top3 - n3);
  }
  const n = rows.length;
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const se = (a: number[]) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length); };
  return { n, pct: pct / n, top3: top3 / n, nullPct: nPct / n, nullTop3: nTop3 / n, delta: mean(d), se: se(d), deltaTop3: mean(d3), seTop3: se(d3) };
}

export function fmt(m: Metrics): string {
  const p = (x: number) => (x * 100).toFixed(1);
  return `n=${m.n}  百分位 ${p(m.pct)}（錯時辰盤 ${p(m.nullPct)}，差 ${p(m.delta)}±${p(m.se)}）  前三命中 ${p(m.top3)}%（錯時辰盤 ${p(m.nullTop3)}%，差 ${p(m.deltaTop3)}±${p(m.seTop3)}；亂猜 25.0%）`;
}

/** 每個特徵單獨當規則（權重 +1）時，真盤勝過錯時辰盤多少：檢討時看哪些條件真的跟盤有關 */
export function featureReport(rows: CacheRow[], palaces: string[], minSupport = 30): { key: string; delta: number; se: number; support: number }[] {
  const keys = new Set<string>();
  for (const r of rows) for (const f of r.charts[0]) for (const k of Object.keys(f)) if (palaces.some(p => k.endsWith(p))) keys.add(k);
  const out = [];
  for (const key of keys) {
    const support = rows.filter(r => r.charts[0].some(f => f[key])).length;
    if (support < minSupport) continue;
    const m = evaluate(rows, { event: '', palaces, weights: { [key]: 1 } });
    out.push({ key, delta: m.delta, se: m.se, support });
  }
  return out.sort((a, b) => b.delta / b.se - a.delta / a.se);
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const arg = (k: string) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
  if (cmd === 'extract') {
    const ev = arg('event') ?? 'death';
    const rows = extract(ev, arg('limit') ? Number(arg('limit')) : undefined);
    console.log(`已快取 ${rows.length} 個個案（${ev}）`);
  } else if (cmd === 'eval') {
    const rules: Rules = JSON.parse(readFileSync(arg('rules') ?? 'backtest/rules/ziwei-death.json', 'utf8'));
    const rows = loadCache(rules.event);
    const splits = (arg('split') ?? 'train,valid').split(',');
    for (const s of splits) console.log(`${s.padEnd(6)} ${fmt(evaluate(rows.filter(r => r.split === s), rules))}`);
  } else if (cmd === 'try') {
    // 臨時試一組權重：--event first_child --palaces 子女 --weights '{"*忌入*":1}'
    const rules: Rules = { event: arg('event') ?? 'death', palaces: (arg('palaces') ?? '命宮,疾厄').split(','), weights: JSON.parse(arg('weights') ?? '{}') };
    const rows = loadCache(rules.event);
    for (const s of (arg('split') ?? 'train,valid').split(',')) console.log(`${s.padEnd(6)} ${fmt(evaluate(rows.filter(r => r.split === s), rules))}`);
  } else if (cmd === 'features') {
    const ev = arg('event') ?? 'death';
    const palaces = (arg('palaces') ?? '命宮,疾厄').split(',');
    const rows = loadCache(ev).filter(r => r.split === (arg('split') ?? 'train'));
    for (const x of featureReport(rows, palaces).slice(0, Number(arg('top') ?? 40))) {
      console.log(`${x.key.padEnd(16, '　')} 差 ${(x.delta * 100).toFixed(1).padStart(5)}±${(x.se * 100).toFixed(1)}  z=${(x.delta / x.se).toFixed(1).padStart(5)}  有此特徵的個案 ${x.support}`);
    }
  } else {
    console.log('用法見檔頭註解');
  }
}

if (process.argv[1]?.endsWith('ziwei-backtest.ts')) main();
