# 黃金選股快照管線

原 golden-screener repo 已刪除（2026-12-22），管線併入本 repo。

- `golden_snapshot.py`：證交所／櫃買盤後公開資料產生全市場快照
  （`docs/data/snapshot.json`），FinMind 財報／價量／法人以
  `pipeline/state/fin.json` 分段回補，先補缺的、再輪替最舊的。
  證交所／櫃買暫時抓不到時，用上一份快照當股票池繼續回補。
- 額度（真正的瓶頸）：FinMind 未登入 300 次/小時、免費 token
  600 次/小時，免費版不能一次抓全市場。主回補每檔只打 3 次
  （財報／價量／法人；ROE 由 EPS 與每股淨值推算，月營收新高
  延後到主回補完成後再補），每輪請求預算
  `GOLDEN_FIN_REQUESTS` 預設未登入 285、有 token 570，
  檔數上限 `GOLDEN_FIN_LIMIT` 預設 220、平行 `GOLDEN_WORKERS`
  預設 4。也就是未登入約 95 檔/輪、設了 `FINMIND_TOKEN`
  Secret 約 190 檔/輪——**設 token 是最有效的加速**。
  中途每波 checkpoint 存檔，撞額度/逾時先發布已完成部分。
- `golden-snapshot.workflow.yml`：排程範本，需複製到
  `.github/workflows/golden-snapshot.yml` 才會跑（每 20 分鐘，
  避開尖峰分鐘 7/27/47）。發布以同 repo `docs/data` 為主、
  不需 token；同步到 ai-company-releases 為選配（需
  `PUBLISH_TOKEN`，失敗不擋）。發布步驟 `if: always()`，
  push 被拒會 rebase 重試，進度不因單次失敗丟掉。
- 注意：一鍵流水線會刪多餘 workflow，跑完要確認這支還在；
  範本改了也要同步到實際 workflow，兩邊不一致會被打回去。
