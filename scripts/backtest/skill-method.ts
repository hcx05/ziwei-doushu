/**
 * 把盲測 subagent 實際用的排序法寫成確定性計分，在全部個案上與錯時辰盤比較。
 *
 *   npx tsx scripts/backtest/skill-method.ts --event first_child --palace 子女 [--sign -1]
 *
 * subagent 照 SKILL.md 看 `years --palace X` 的「涉及X」行（已排除整個大限都一樣的項目），排序為：
 *   1. 被引動的層數（本命／大限／流年，0–3）多者優先
 *   2. 碰到該宮的四化條數多者優先
 *   3. 吉化（祿權科）減化忌多者優先（--sign -1 時反過來，用於死亡）
 * 盲測每回只有 8 題；這裡用全部個案（第一個孩子 292 件）量同一套方法，檢定力大得多。
 */
import { evaluateWith, fmt, loadCache } from './ziwei-backtest';
import type { Features } from './ziwei-features';

const args = process.argv.slice(2);
const arg = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const event = arg('event') ?? 'first_child';
const palace = arg('palace') ?? '子女';
const sign = Number(arg('sign') ?? 1);

const re = new RegExp(`^(流年|大限|生年)(祿|權|科|忌)(入|沖)(本命|大限|流年)${palace}$`);

/** 與 years 工具相同：大限、生年四化落在本命或大限層，整個大限內年年相同，不算 */
function varying(f: Features) {
  const out: { layer: string; hua: string; n: number }[] = [];
  for (const [k, n] of Object.entries(f)) {
    const m = k.match(re);
    if (!m) continue;
    const [, src, hua, , layer] = m;
    if (src !== '流年' && layer !== '流年') continue;
    out.push({ layer, hua, n });
  }
  return out;
}

const scorers: Record<string, (f: Features) => number> = {
  '層數→條數→吉化（subagent 用法）': f => {
    const v = varying(f);
    const layers = new Set(v.map(x => x.layer)).size;
    const count = v.reduce((s, x) => s + x.n, 0);
    const good = v.reduce((s, x) => s + (x.hua === '忌' ? -x.n : x.n), 0) * sign;
    return layers * 10000 + count * 100 + good;
  },
  '只看三層齊動': f => (new Set(varying(f).map(x => x.layer)).size === 3 ? 1 : 0),
  '只看層數': f => new Set(varying(f).map(x => x.layer)).size,
  '只看條數': f => varying(f).reduce((s, x) => s + x.n, 0),
};

const rows = loadCache(event);
for (const [name, sc] of Object.entries(scorers)) {
  console.log(`== ${name}`);
  for (const split of ['train', 'valid', 'sealed'] as const) {
    const r = rows.filter(x => x.split === split);
    console.log(`${split.padEnd(6)} ${fmt(evaluateWith(r, sc))}`);
  }
}
