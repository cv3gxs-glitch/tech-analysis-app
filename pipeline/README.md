# 黃金選股快照管線

原 golden-screener repo 已刪除（2026-12-22），管線併入本 repo。

- `golden_snapshot.py`：證交所／櫃買盤後公開資料產生全市場快照
  （`docs/data/snapshot.json`），FinMind 財報／價量／法人以
  `pipeline/state/fin.json` 分段回補，每輪 `GOLDEN_FIN_LIMIT` 檔
  （預設 150），先補缺的、再輪替最舊的。`FINMIND_TOKEN` 可選。
- `golden-snapshot.workflow.yml`：排程範本，需複製到
  `.github/workflows/golden-snapshot.yml` 才會跑；發布快照到
  公開的 ai-company-releases（`golden-snapshot.json`），App 優先抓那裡，
  本 repo 的 `docs/data/snapshot.json` 為備援。發布需 repo Secret
  `PUBLISH_TOKEN`（AI智能公司流水線會自動同步）。
- 注意：一鍵流水線會刪多餘 workflow，跑完要確認這支還在。
