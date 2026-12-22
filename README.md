# 技術分析 App

台股＋美股 K 線、指標判讀、趨勢線、布林通道、支撐壓力、盤中四線與當沖條件。React + Capacitor Android App，作者：平凡人。

## 功能

- 台股上市／上櫃／興櫃、美股日／週／月 K（週月線由日 K 合併）
- MA、KD、RSI、MACD、布林通道、乖離率、趨勢線、斐波那契、支撐壓力
- 今日決策三閘門（置頂、細節可收合）、AI 三週期綜合判定（自填免費金鑰）
- 趨勢濾網訊號加權（強勢多頭排列下 KD 超買降為中性）、量價背離觀察提醒（附同條件回測）
- 指標判讀橫向捲動表（首欄固定）、圖例標籤長按拖曳排序（localStorage 記住）
- 日／週／月預設顯示最近 60 根 K（可調 40～300）、趨勢線細線
- 盤中四線盯盤、當沖六項條件檢核（含量價線）與全市場候選掃描（即時報價備援）
- 融資融券、自選清單、App 內更新檢查（公開更新清單）
- 更新紀錄 `src/changelog.json`：編譯流水線依 commit 自動產生新版條目，關於頁直接顯示

## 資料來源

FinMind（台股日 K、融資融券；價格為未還原權息原始價）、證交所／櫃買中心即時報價、Yahoo Finance（分鐘 K、美股）。僅供研究參考，不構成投資建議。

## 開發

```bash
npm ci
npm test
npm run build
npx cap sync android
```

## 簽章與發布

正式版編譯（assembleRelease）由 GitHub Actions 執行，簽章金鑰只從 GitHub Secrets 注入，repo 內不放金鑰與密碼。需要的 Secrets：

- `ANDROID_KEYSTORE_BASE64`：keystore（.p12）檔案的 base64
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

缺少任一 secret 編譯會直接失敗並說明。版號格式 `a.b.cd`（如 1.0.02），編譯流水線會自動遞增；App 內更新檢查讀公開更新清單（versionName／apkUrl／releaseUrl），不依賴私有 repo 的 Releases API。更新紀錄不用手寫：流水線編譯前取上次版號後的 commit，自動把新版條目寫進 `src/changelog.json` 與版號同一次推送。

注意：舊金鑰曾出現在 repo 歷史中，建議改用新金鑰並把新金鑰只放 Secrets（換金鑰後舊版需重裝一次才能更新）。
