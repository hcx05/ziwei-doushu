/** 盲測差一年檢查：真實年份與候選差 0、1、≥2 年的次數，對照亂猜期望（看有沒有系統性差一年，如流年起算錯）。用法：npx tsx scripts/backtest/near-miss.ts */
import { readdirSync, readFileSync } from 'node:fs';
import { loadCases, windowFor } from './ziwei-backtest';
const cases = new Map(loadCases().map(c => [c.id, c]));
const o = [0, 0, 0], e = [0, 0, 0]; const oc = [0,0,0], ec=[0,0,0];
for (const f of readdirSync('backtest/runs')) {
  const r = JSON.parse(readFileSync('backtest/runs/' + f, 'utf8'));
  for (const d of r.detail) {
    if (!d.candidates.length) continue;
    const ys = windowFor(cases.get(d.id)!, r.event, d.truth);
    const b = (t: number) => { const m = Math.min(...d.candidates.map((x: number) => Math.abs(t - x))); return m === 0 ? 0 : m === 1 ? 1 : 2; };
    const O = d.control ? oc : o, E = d.control ? ec : e;
    O[b(d.truth)]++;
    for (const y of ys) E[b(y)] += 1 / ys.length;
  }
}
console.log('真時辰 觀察 命中/差1/差2+', o, '期望', e.map(x => x.toFixed(1)));
console.log('對照   觀察', oc, '期望', ec.map(x => x.toFixed(1)));
