# 回測與自動進化（紫微應期）

目的：用**已經發生過**的事檢查本倉庫算得準不準，按結果修改規則；只有在沒參與挑規則的資料上也變好，才採用修改。

> **2026-11-29 已停止**：跑了 25 輪，沒有任何修改同時通過三組驗收，依停止條件結束。結果見 [SUMMARY.md](SUMMARY.md)，逐輪紀錄見 [LOG.md](LOG.md)。

## 資料

`cases.json`：2,806 位歷史人物，包括出生時刻（含時區、經度）、性別和事件日期。
- 出生資料：Gauquelin 檔案（法、義、比、德等國的戶籍出生登記，分鐘級），經 [g5](https://github.com/tig12/g5) 整理，GPL-3.0。
- 事件日期：Wikidata（CC0），包括死亡日（日級）、第一個孩子的出生日（日級，且其他子女都確定較晚）、第一次結婚日（月級以上，且所有配偶聲明都有日期）。
- 件數：死亡 2,767、第一個孩子 275、第一次結婚 48。以男性、19 至 20 世紀歐洲人為主。
- 分組以 Wikidata ID 雜湊固定：
  - `train`（50%）：挑規則用。
  - `valid`（30%）：驗收修改、出盲測題用。
  - `sealed`（20%）：只做定期報告，不拿來挑規則。

重建資料：

```bash
python3 scripts/backtest/parse_g5.py <g5 目錄> g5.json
```

```bash
python3 scripts/backtest/wd_fetch.py g5.json wd.json
```

```bash
python3 scripts/backtest/combine.py g5.json wd.json backtest/cases.json
```

```bash
python3 scripts/backtest/marriage_check.py backtest/cases.json
```

```bash
python3 scripts/backtest/child_check.py backtest/cases.json
```

最後兩步收緊「第一次」：另有沒日期的配偶或子女，或可能有更早的婚姻、子女，就移到 `dropped`，不用於回測。

## 兩層測試

### 1. 確定性回測（不花模型費用）

`scripts/backtest/ziwei-backtest.ts`

- **題目**：已知某事發生在某 12 年窗口內。真實年份在窗口中的位置以雜湊固定，看不出來。用 `rules/*.json` 的權重替每年打分，看真實年份排第幾。
- **特徵**：流年、大限、生年四化入或沖本命、大限、流年三層的目標宮，以及流年命宮落在哪一宮等。全部由排盤引擎算出。
- **對照**：同一個人、同一天，改用其他 11 個時辰排盤，再用同一套規則打分。
  - 規則只有在真盤**明顯勝過錯時辰盤**時，才算抓到跟這張盤有關的東西。
  - 只勝過亂猜（百分位 50%、前三命中 25%）不算，因為流年干支、年齡這類規律對誰都一樣。

```bash
npx tsx scripts/backtest/ziwei-backtest.ts extract --event death
```

```bash
npx tsx scripts/backtest/ziwei-backtest.ts eval --rules backtest/rules/ziwei-death.json
```

```bash
npx tsx scripts/backtest/ziwei-backtest.ts features --event death --palaces 命宮,疾厄
```

### 1b. 八字回測

`scripts/backtest/bazi-backtest.ts`：方法同上。差別是對照盤改成**錯日期盤**（出生日期平移 ±3 到 ±28 天），因為八字的錯時辰盤只換時柱。流年以立春換年；引擎只支援 1901 年以後出生。

```bash
npx tsx scripts/backtest/bazi-backtest.ts try --event death --weights '{"歲運並臨":1}'
```

### 2. Subagent 盲測（花模型費用）

`scripts/backtest/blind.ts`，提示範本見 `BLIND-PROMPT.md`。

- 每輪從 `valid` 抽 8 題，分給兩個 subagent。它們照 `SKILL.md` 用工具排盤，每題挑三個年份，不給姓名。
- **安慰劑對照**：約一半題目暗中把出生時刻平移成錯時辰，subagent 不知道是哪幾題。
  - 真時辰題要明顯比錯時辰題準，才算 skill 有用。
  - 兩者一樣準，代表命中來自年齡常識等盤外線索。

```bash
npx tsx scripts/backtest/blind.ts make --round N --event first_child --n 8
```

```bash
npx tsx scripts/backtest/blind.ts grade --round N --event first_child --n 8 --answers 答案.json
```

```bash
npx tsx scripts/backtest/blind.ts summary
```

## 進化迴圈（每輪）

1. **檢討**：看 `features` 報告，哪些條件真盤勝過錯時辰盤（z 值）；再看盲測 subagent 的依據，找出方法上的錯，例如看錯宮、看錯層、誤讀工具輸出。
2. **修改**。範圍只限古籍與倪師規則之內的取捨，例如看哪幾宮、哪幾層、哪幾化、入或沖，不自創規則。改動落在以下其中一處：
   - `rules/*.json`
   - `years` 工具
   - `SKILL.md` 的應期寫法
3. **驗收**：`valid` 上真盤勝過錯時辰盤的差距要比現行版本大，且 z ≥ 2，才暫時採用到 `rules/*.json`。否則撤回，並記為失敗嘗試。
   - **要改到使用者看得到的地方**（`years` 排序、`SKILL.md` 寫法），還得在 `sealed` 組重現（差 > 0 且 z ≥ 2）。
   - `sealed` 不重現就退回。第 5 輪已發生一次：死亡規則 v1、v2 過了 train、valid，但 sealed 沒有重現。
4. **記錄**：寫進 `LOG.md`。每 5 輪報一次 `sealed` 成績。
5. 跑 `npm test`，提交並推送。

## 節奏

- 每輪做完立刻排下一輪：用 send_later 延遲 1 分鐘，排到本 session。
- 另有每小時一次的排程任務當備援，萬一鏈斷了，最多一小時內會接上。
- 使用者說「停」時，刪掉排程任務，也不再排下一輪。
- **停止條件**：跑到第 25 輪為止。到時若沒有任何修改同時通過 train、valid、sealed，就自動停止，刪除排程並寫總結（使用者在第 19 輪後指示）。

## 已知限制

- 樣本以 19 至 20 世紀歐洲男性為主；結婚只有 48 件，第一個孩子只有 275 件。Wikidata 可能漏收子女，「第一個孩子」仍不保證是真的第一個。
- 盲測每輪只有 8 題，要累積很多輪才看得出差別；每輪的命中率波動很大，不能單看一輪。
- subagent 看得到倉庫，「不讀 `backtest/`」靠指示約束。
- 反覆用 `valid` 驗收，久了也會對它過度擬合，所以另留 `sealed` 只看不挑。
