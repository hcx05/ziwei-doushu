/**
 * 檢定力檢查：在快取裡植入已知大小的人工訊號，看回測流程偵測得到多小的效果。
 *
 *   npx tsx scripts/backtest/power-check.ts --cache backtest/cache/bazi-death-all.json
 *   npx tsx scripts/backtest/power-check.ts --event death            （紫微快取）
 *
 * 植入法：真盤以機率 p 在真實年份打上「假特徵」，否則打在窗口內隨機一年；
 * 11 張對照盤一律打在隨機一年。規則只看這個假特徵。p=0 時應測不到（檢查無偏），
 * p 越大，真盤應越明顯勝過對照盤。用固定亂數種子，結果可重現。
 */
import { existsSync, readFileSync } from 'node:fs';
import { evaluateWith, fmt, loadCache, type CacheRow } from './ziwei-backtest';

const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const cachePath = arg('cache');
const rows: CacheRow[] = cachePath && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : loadCache(arg('event') ?? 'death');

let seed = 12345;
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };

for (const p of [0, 0.02, 0.05, 0.1, 0.2, 1]) {
  seed = 12345;
  const planted: CacheRow[] = rows.map(r => {
    const ti = r.years.indexOf(r.truth);
    const charts = r.charts.map((ch, k) => {
      const at = k === 0 && rand() < p ? ti : Math.floor(rand() * r.years.length);
      return ch.map((_, yi) => (yi === at ? { 假特徵: 1 } : {}));
    });
    return { ...r, charts };
  });
  for (const split of ['train', 'valid']) {
    const m = evaluateWith(planted.filter(r => r.split === split), f => f['假特徵'] ?? 0);
    console.log(`p=${String(p).padEnd(4)} ${split.padEnd(5)} ${fmt(m)}  z=${(m.delta / m.se).toFixed(1)}`);
  }
}
