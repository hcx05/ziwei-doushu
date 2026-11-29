/**
 * 紫微應期回測：逐年特徵。
 *
 * 每一年取一組「規則事實」當特徵（全部由排盤引擎確定性算出，不含判斷）：
 *   - 四化引動：來源（流年／大限／生年）× 四化（祿權科忌）× 落在哪一層（本命／大限／流年）的目標宮，
 *     關係是「入」（落在該宮）或「沖」（化忌落在對宮）。
 *     生年四化對本命宮終身不變，不算特徵（對每一年都一樣，不能分辨年份）。
 *   - 宮位疊併：流年命宮落在本命或大限的目標宮；大限命宮落在本命目標宮。
 * 特徵名例：「流年忌入大限疾厄」「流年命宮在本命疾厄」。
 */
import { branchOfLayerPalace, branchOfStar, natalTransforms, yearContext, type YearContext } from '../../lib/systems/ziwei/layers';
import type { SiHua, ZiweiChart } from '../../lib/systems/ziwei/types';
import { LUCUN_TABLE, TIANKUI_TABLE } from '../../lib/systems/ziwei/constants';

const SIHUA: SiHua[] = ['祿', '權', '科', '忌'];

/**
 * 小限（《全書》卷二〈安小限訣〉）：寅午戌人起辰宮，申子辰人自戌宮，巳酉丑人起未宮，亥卯未人起丑宮；
 * 不論陰陽，男順數、女逆數，一歲一宮。回傳該年（虛歲）小限所在地支（0=子）。
 */
export function xiaoXianBranch(chart: ZiweiChart, year: number): number {
  const yb = chart.lunarInfo.yearBranch;
  const start = [10, 7, 4, 1][yb % 4]; // 申子辰→戌、巳酉丑→未、寅午戌→辰、亥卯未→丑（按 yb%4：子0 丑1 寅2 卯3）
  const age = year - chart.lunarInfo.lunarYear + 1;
  const step = chart.birthInfo.gender === 'male' ? age - 1 : -(age - 1);
  return (((start + step) % 12) + 12) % 12;
}

/**
 * 流年羊陀（《全書》：「羊陀憑太歲以引行」「羊陀夾忌為敗局」）：依流年天干安流年祿存，
 * 擎羊在祿存前一宮、陀羅在後一宮（與本命安法同，用引擎的祿存表）。ZIWEI_SHA=1 時加入特徵。
 */
const WITH_SHA = process.env.ZIWEI_SHA === '1';
export function liuNianLuCun(year: number): number {
  return LUCUN_TABLE[(((year - 4) % 10) + 10) % 10];
}

/**
 * 流年紅鸞天喜（《全書》〈安紅鸞天喜訣〉：「卯上起子逆數之，數到當生太歲支，坐守此宮紅鸞位，對宮天喜不差移」），
 * 以流年地支代入太歲支。ZIWEI_LUAN=1 時加入特徵。
 */
const WITH_LUAN = process.env.ZIWEI_LUAN === '1';
export function liuNianHongLuan(yearBranch: number): number {
  return (((3 - yearBranch) % 12) + 12) % 12;
}

/** 流年天魁天鉞（《全書》〈安天魁天鉞訣〉，以流年天干代入；用引擎的魁鉞表）。ZIWEI_KUI=1 時加入特徵。 */
const WITH_KUI = process.env.ZIWEI_KUI === '1';

/** ZIWEI_XIAOXIAN=1 時加入小限層特徵（另存快取，避免影響既有規則的通配比對） */
const WITH_XIAOXIAN = process.env.ZIWEI_XIAOXIAN === '1';

export type Features = Record<string, number>;

export function yearFeatures(chart: ZiweiChart, year: number, palaces: string[]): Features {
  const ctx: YearContext = yearContext(chart, year);
  const f: Features = {};
  const add = (k: string) => { f[k] = (f[k] ?? 0) + 1; };
  const natal = natalTransforms(chart);
  const sources: [string, Record<SiHua, string> | undefined][] = [
    ['流年', ctx.liuNian.transforms],
    ['大限', ctx.daXianSiHua?.transforms],
    ['生年', natal],
  ];
  for (const palace of palaces) {
    const targets: { layer: string; branch: number }[] = [];
    const natalP = chart.palaces.find(p => p.name === palace);
    if (natalP) targets.push({ layer: '本命', branch: natalP.branch });
    for (const l of ctx.layers) targets.push({ layer: l.label, branch: branchOfLayerPalace(l.mingBranch, palace) });
    const xx = WITH_XIAOXIAN ? xiaoXianBranch(chart, year) : undefined;
    if (xx !== undefined) targets.push({ layer: '小限', branch: branchOfLayerPalace(xx, palace) });
    for (const [src, t] of sources) {
      if (!t) continue;
      for (const h of SIHUA) {
        const b = branchOfStar(chart, t[h]);
        if (b === undefined) continue;
        for (const tg of targets) {
          if (src === '生年' && tg.layer === '本命') continue;
          if (b === tg.branch) add(`${src}${h}入${tg.layer}${palace}`);
          else if (h === '忌' && (b + 6) % 12 === tg.branch) add(`${src}忌沖${tg.layer}${palace}`);
        }
      }
    }
    if (natalP && ctx.liuNianBranch === natalP.branch) add(`流年命宮在本命${palace}`);
    if (ctx.daXianBranch !== undefined && ctx.liuNianBranch === branchOfLayerPalace(ctx.daXianBranch, palace)) add(`流年命宮在大限${palace}`);
    if (natalP && ctx.daXianBranch === natalP.branch) add(`大限命宮在本命${palace}`);
    if (natalP && xx !== undefined && xx === natalP.branch) add(`小限命宮在本命${palace}`);
    if (WITH_KUI) {
      const [kui, yue] = TIANKUI_TABLE[(((year - 4) % 10) + 10) % 10];
      for (const tg of targets) {
        if (tg.branch === kui) add(`流年魁入${tg.layer}${palace}`);
        if (tg.branch === yue) add(`流年鉞入${tg.layer}${palace}`);
      }
    }
    if (WITH_LUAN) {
      const hl = liuNianHongLuan(ctx.liuNianBranch), tx = (hl + 6) % 12;
      for (const tg of targets) {
        if (tg.branch === hl) add(`流年紅鸞入${tg.layer}${palace}`);
        if (tg.branch === tx) add(`流年天喜入${tg.layer}${palace}`);
      }
    }
    if (WITH_SHA) {
      const lc = liuNianLuCun(year), yang = (lc + 1) % 12, tuo = (lc + 11) % 12;
      // 夾忌：流年、大限、生年化忌落在流年祿存宮（被流年羊陀夾）
      const jiInLc = sources.some(([, t]) => t && branchOfStar(chart, t['忌']) === lc);
      for (const tg of targets) {
        if (tg.branch === yang) add(`流年羊入${tg.layer}${palace}`);
        if (tg.branch === tuo) add(`流年陀入${tg.layer}${palace}`);
        if (jiInLc && tg.branch === lc) add(`羊陀夾忌在${tg.layer}${palace}`);
      }
    }
    // 流年地支沖目標宮（太歲沖）
    if (natalP && (ctx.liuNianBranch + 6) % 12 === natalP.branch) add(`流年太歲沖本命${palace}`);
  }
  return f;
}

/** 權重表：鍵是特徵名，或含 * 的通配（例「*忌*疾厄」）。同一特徵符合多個鍵時權重相加。 */
export function makeScorer(weights: Record<string, number>): (f: Features) => number {
  const rules = Object.entries(weights).map(([k, w]) => ({ re: new RegExp('^' + k.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'), w }));
  const memo = new Map<string, number>();
  const wOf = (k: string) => {
    let w = memo.get(k);
    if (w === undefined) { w = rules.reduce((s, r) => s + (r.re.test(k) ? r.w : 0), 0); memo.set(k, w); }
    return w;
  };
  return f => Object.entries(f).reduce((s, [k, v]) => s + wOf(k) * v, 0);
}
