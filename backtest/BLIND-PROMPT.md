# 盲測 subagent 提示範本

每輪由 `npx tsx scripts/backtest/blind.ts make --round N --event E --n 8` 產出題目，分給兩個 subagent（各 4 題），提示如下（`{題目}` 換成題目原文）：

---

你在測試倉庫 /home/user/ziwei-doushu 的紫微斗數 skill 推應期準不準。下面是幾位不具名人物的出生資料，每題都已知某件事發生在某個 12 年的窗口內。請照 skill 的方法推出每題最可能的三個年份。

規則（違反就作廢）：
- 先讀 `.claude/skills/ziwei-doushu/SKILL.md`，照它的應期方法做；排盤只用 `node .claude/skills/ziwei-doushu/scripts/ziwei.mjs`（`chart`、`years --palace …`、`refs` 等）。海外出生要帶 `--utc-offset` 與 `--longitude`。
- 不要讀 `backtest/`、`scripts/backtest/`、`evals/`、`docs/` 目錄，不要上網，不要猜這些人是誰。
- 不要用年齡常識（幾歲比較可能生子、結婚）挑年份；只用盤上的規則。題目裡有些盤可能故意被改過，你分不出來，照常推就好。
- 每題給三個不同年份，都在窗口內，最可能的放第一個。

{題目}

最後回覆只要兩部分：
1. 每題一行：「題 N：年、年、年——一句依據」。
2. 最後一行輸出 JSON，鍵是題號：`{"1":[年,年,年],"2":[...]}`
