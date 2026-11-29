/**
 * 流年換年口徑比較：正月初一換年（本倉庫現行）vs 立春換年（部分流派）。
 *
 *   npx tsx scripts/backtest/jieqi-year.ts --event death --rules backtest/rules/ziwei-death.json
 *
 * 只有生日落在兩個換年點之間（約一月下旬到二月中）的事件，兩種口徑的流年不同。
 * 對這些個案，分別把真實年份標成兩種口徑，用同一份快取與規則算「真盤 vs 錯時辰盤」的差。
 * 立春以東八區交節日為準，當天算新年。
 */
import { readFileSync } from 'node:fs';
import { jieqiEvents } from '../../lib/systems/qimen/engine';
import { evaluateWith, fmt, loadCache, loadCases, type CacheRow } from './ziwei-backtest';
import { makeScorer } from './ziwei-features';

const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const event = arg('event') ?? 'death';
const rules = JSON.parse(readFileSync(arg('rules') ?? `backtest/rules/ziwei-${event}.json`, 'utf8'));
const sc = makeScorer(rules.weights);
const score = (f: Record<string, number>) => sc(Object.fromEntries(Object.entries(f).filter(([k]) => rules.palaces.some((p: string) => k.endsWith(p)))));

const lichun = new Map<number, string>();
function lichunYear(date: string): number {
  const y = Number(date.slice(0, 4));
  if (!lichun.has(y)) lichun.set(y, jieqiEvents(y, y).find(e => e.name === '立春' && e.time.startsWith(String(y)))!.time.slice(0, 10));
  return date >= lichun.get(y)! ? y : y - 1;
}

const dates = new Map(loadCases().map(c => [c.id, c.events[event]]));
const rows = loadCache(event);
const asLunar: CacheRow[] = [], asLichun: CacheRow[] = [];
for (const r of rows) {
  const d = dates.get(r.id); if (!d) continue;
  const ly = lichunYear(d);
  if (ly === r.truth || !r.years.includes(ly)) continue;
  asLunar.push(r); asLichun.push({ ...r, truth: ly });
}
console.log(`兩種口徑流年不同、且都在窗口內的個案：${asLunar.length}/${rows.length}`);
for (const split of ['train', 'valid', 'sealed']) {
  const a = asLunar.filter(r => r.split === split), b = asLichun.filter(r => r.split === split);
  if (!a.length) continue;
  console.log(`${split} 正月初一：${fmt(evaluateWith(a, score))}`);
  console.log(`${split} 立春　　：${fmt(evaluateWith(b, score))}`);
}
