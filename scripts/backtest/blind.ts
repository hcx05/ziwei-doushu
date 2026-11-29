/**
 * Subagent 盲測：讓模型照 ziwei-doushu skill 推應期，再自動對答案。
 *
 *   npx tsx scripts/backtest/blind.ts make  --round 3 --event first_child --n 6   → 印出題目（不含姓名、不含答案）
 *   npx tsx scripts/backtest/blind.ts grade --round 3 --answers 答案.json          → 對答案、寫 backtest/runs/round-3.json
 *
 * 題目只給出生資料與一個 12 年窗口（真實年份在窗口中的位置以雜湊固定、看不出來），
 * 請模型挑最可能的三年。亂猜命中率 3/12 = 25%。
 * 安慰劑對照：約一半題目暗中把出生時刻平移 2k 小時（錯時辰盤），模型不知道哪些題被換過。
 * 真時辰題的命中率要明顯高於錯時辰題，才算盤本身有用；兩者一樣高，代表命中來自年齡常識等盤外線索。
 * 只從 valid 組抽題；train 組留給確定性回測挑規則，sealed 組只做定期報告。
 * answers.json 格式：{ "題號": [年, 年, 年], ... }
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { eventLunarYear, loadCases, windowFor, WINDOW, type Case } from './ziwei-backtest';

const EVENT_TEXT: Record<string, string> = {
  first_child: '有了第一個孩子（第一個孩子出生）',
  first_marriage: '第一次結婚',
  death: '過世',
};

const h = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * 每題的時辰平移量：0 為真時辰；1–11 為平移 2k 小時的錯時辰。
 * 第 4 輪起每輪剛好一半題目是對照（按雜湊排序取前一半），第 1–3 輪按雜湊奇偶，對照題數不固定。
 */
function shiftsFor(round: number, ids: string[]): Map<string, number> {
  const x = (id: string) => parseInt(h(`shift:${round}:${id}`).slice(0, 8), 16);
  const out = new Map<string, number>();
  if (round <= 3) {
    // 舊口徑原樣保留，才能重現當時的題目：第 1、2 輪用有號右移 >>（大於 2^31 時平移量可能為負或 0，0 即真時辰）
    for (const id of ids) { const v = x(id); out.set(id, v % 2 === 0 ? 0 : 1 + (round <= 2 ? (v >> 1) % 11 : (v >>> 1) % 11)); }
    return out;
  }
  const order = [...ids].sort((a, b) => x(a) - x(b));
  order.forEach((id, i) => out.set(id, i < Math.floor(ids.length / 2) ? 1 + (x(id) >>> 1) % 11 : 0));
  return out;
}

function shiftedTime(time: string, k: number): string {
  const [hh, mm] = time.split(':').map(Number);
  return `${String((((hh + 2 * k) % 24) + 24) % 24).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * 事後發現事件資料有誤的題目（例如 Wikidata 另有更早的婚姻）：不計入累計，原始評分檔保留不動。
 * 格式：{ "事件": { "id": "原因" } }
 */
function excluded(): Record<string, Record<string, string>> {
  const p = 'backtest/runs/excluded.json';
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
}

/** 前幾回出過的個案（第 5 回起不再重複出題） */
function usedIds(round: number, event: string): Set<string> {
  const used = new Set<string>();
  if (round < 5 || !existsSync('backtest/runs')) return used;
  for (const f of readdirSync('backtest/runs')) {
    const m = f.match(/^round-(\d+)-(.+)\.json$/);
    if (!m || Number(m[1]) >= round || m[2] !== event) continue;
    for (const d of JSON.parse(readFileSync(`backtest/runs/${f}`, 'utf8')).detail) used.add(d.id);
  }
  return used;
}

/**
 * 題目的事件日期。第 11 輪起 marriage_check.py 把存疑的結婚日期移到 dropped；
 * 第 10 輪以前出題時這些還在，照舊納入，舊題才能原樣重現（累計時由 excluded.json 剔除）。
 */
function eventDate(c: Case, event: string, round: number): string | undefined {
  return c.events[event] ?? (round <= 10 ? c.dropped?.[event]?.date : undefined);
}

function pick(round: number, event: string, n: number) {
  const used = usedIds(round, event);
  return loadCases()
    .filter(c => c.split === 'valid' && eventDate(c, event, round) && !used.has(c.id))
    .sort((a, b) => h(`${round}:${a.id}`).localeCompare(h(`${round}:${b.id}`)))
    .slice(0, n);
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const arg = (k: string) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
  const round = Number(arg('round') ?? 1);
  const event = arg('event') ?? 'first_child';
  const n = Number(arg('n') ?? 6);
  const cases = pick(round, event, n);
  const shifts = shiftsFor(round, cases.map(c => c.id));
  if (cmd === 'summary') {
    // 累計各輪：真時辰題 vs 錯時辰對照題的命中率（附 95% 區間，常態近似）
    const files = existsSync('backtest/runs') ? readdirSync('backtest/runs').filter(f => f.endsWith('.json')) : [];
    const acc: Record<string, { rn: number; rh: number; cn: number; ch: number; rounds: number }> = {};
    const excl = excluded();
    for (const f of files) {
      const r = JSON.parse(readFileSync(`backtest/runs/${f}`, 'utf8'));
      if (!r.detail) continue;
      const a = (acc[r.event] ??= { rn: 0, rh: 0, cn: 0, ch: 0, rounds: 0 });
      for (const d of r.detail) {
        if (excl[r.event]?.[d.id]) continue;
        if (d.control) { a.cn++; if (d.hit) a.ch++; } else { a.rn++; if (d.hit) a.rh++; }
      }
      a.rounds++;
    }
    const ci = (k: number, n: number) => { const p = k / n; const e = 1.96 * Math.sqrt(p * (1 - p) / n); return `${(p * 100).toFixed(0)}%（${Math.max(0, (p - e) * 100).toFixed(0)}–${Math.min(100, (p + e) * 100).toFixed(0)}%）`; };
    for (const [ev, a] of Object.entries(acc)) {
      console.log(`${ev}：${a.rounds} 輪；真時辰 ${a.rh}/${a.rn} = ${a.rn ? ci(a.rh, a.rn) : '—'}；錯時辰對照 ${a.ch}/${a.cn} = ${a.cn ? ci(a.ch, a.cn) : '—'}；亂猜 25%`);
    }
    return;
  }
  if (cmd === 'make') {
    cases.forEach((c, i) => {
      const truth = eventLunarYear(eventDate(c, event, round)!);
      const ys = windowFor(c, event, truth);
      const off = c.utc_offset >= 0 ? `+${c.utc_offset}` : String(c.utc_offset);
      console.log(`### 題 ${i + 1}`);
      console.log(`出生：公曆 ${c.date} ${shiftedTime(c.time, shifts.get(c.id)!)}（UTC${off}，出生地經度 ${c.lon}），${c.gender}。`);
      console.log(`已知：此人在 ${ys[0]}–${ys[WINDOW - 1]} 年（農曆年）之間的某一年${EVENT_TEXT[event]}。\n`);
    });
  } else if (cmd === 'grade') {
    const answers: Record<string, number[]> = JSON.parse(readFileSync(arg('answers')!, 'utf8'));
    const detail = cases.map((c, i) => {
      const truth = eventLunarYear(eventDate(c, event, round)!);
      const cand = (answers[String(i + 1)] ?? []).slice(0, 3);
      return { q: i + 1, id: c.id, control: shifts.get(c.id) !== 0, truth, candidates: cand, hit: cand.includes(truth) };
    });
    const real = detail.filter(d => !d.control), ctrl = detail.filter(d => d.control);
    const hit = real.filter(d => d.hit).length, ctrlHit = ctrl.filter(d => d.hit).length;
    const out = { round, event, real: { n: real.length, hits: hit }, control: { n: ctrl.length, hits: ctrlHit }, chance: 3 / WINDOW, detail };
    if (!existsSync('backtest/runs')) mkdirSync('backtest/runs', { recursive: true });
    writeFileSync(`backtest/runs/round-${round}-${event}.json`, JSON.stringify(out, null, 1));
    console.log(`第 ${round} 輪 ${event}：真時辰題命中 ${hit}/${real.length}，錯時辰對照題命中 ${ctrlHit}/${ctrl.length}（亂猜 25%）`);
    for (const d of detail) console.log(`  題 ${d.q}${d.control ? '（對照）' : ''}：真實 ${d.truth}，候選 ${d.candidates.join('、') || '（無）'} ${d.hit ? '✓' : '✗'}`);
  }
}
main();
