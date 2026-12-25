import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sma, ema, calcRSI, calcMACD, calcBoll, calcKD, isStrongUptrend, kdScoreContribution, volumeDivergenceAt } from '../src/lib/indicators.ts';
import { applySavedOrder, reorderKeys } from '../src/lib/legendOrder.ts';

// SMA / EMA
assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
assert.equal(ema([10, 10, 10], 5).at(-1), 10);

// RSI: monotonic rise -> 100, flat -> finite
const rising = Array.from({ length: 30 }, (_, i) => 100 + i);
assert.equal(calcRSI(rising).at(-1), 100);

// MACD of constant series is zero
const macd = calcMACD(Array(60).fill(50));
assert.ok(Math.abs(macd.dif.at(-1)) < 1e-9);

// Bollinger: mid is SMA20, upper >= mid >= lower
const closes = Array.from({ length: 40 }, (_, i) => 100 + Math.sin(i) * 5);
const bollBars = closes.map((close, i) => ({ date: `202601${String((i % 28) + 1).padStart(2, '0')}`, open: close, high: close + 1, low: close - 1, close, volume: 1000 }));
const boll = calcBoll(bollBars);
assert.ok(boll.upperNow >= boll.midNow && boll.midNow >= boll.lowerNow);
assert.ok(boll.percentB !== null);

// KD stays within a sane band for ordinary data
const bars = closes.map((close, i) => ({
  date: `202601${String((i % 28) + 1).padStart(2, '0')}`,
  open: close, high: close + 1, low: close - 1, close, volume: 1000,
}));
const kd = calcKD(bars);
assert.ok(kd.k.at(-1) >= 0 && kd.k.at(-1) <= 100);

// Version consistency: package.json == build.gradle == AboutDialog
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const gradle = readFileSync(new URL('../android/app/build.gradle', import.meta.url), 'utf8');
const about = readFileSync(new URL('../src/components/AboutDialog.tsx', import.meta.url), 'utf8');
assert.ok(gradle.includes(`versionName "${pkg.version}"`), 'gradle versionName matches package.json');
assert.ok(about.includes("from '../../package.json'") && about.includes('PLUGIN_VERSION: string = pkg.version'), 'AboutDialog version is single-sourced from package.json');
assert.ok(/versionCode \d+/.test(gradle));
// Version format a.b.cd (e.g. 1.0.02); pipeline auto-bumps, so don't hard-code the value
assert.ok(/^\d+\.\d+\.\d{2}$/.test(pkg.version), 'version format a.b.cd');

// Author is 平凡人 everywhere
assert.ok(about.includes("PLUGIN_AUTHOR = '平凡人'"), 'AboutDialog author');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
assert.ok(readme.includes('作者：平凡人'), 'README author');
for (const [name, text] of [['AboutDialog', about], ['README', readme]]) {
  assert.ok(!text.includes('平平'+'凡人'), `${name} author name correct`);
}

// Update check reads the public gist manifest, not the private repo Releases API
const updateCheck = readFileSync(new URL('../src/lib/updateCheck.ts', import.meta.url), 'utf8');
assert.ok(updateCheck.includes('raw.githubusercontent.com/cv3gxs-glitch/ai-company-releases/main/tech-analysis-app.json'), 'releases manifest URL');
assert.ok(updateCheck.includes('404'), 'missing manifest treated as up-to-date');
assert.ok(!updateCheck.includes('api.github.com'), 'no GitHub Releases API');
for (const field of ['versionName', 'apkUrl', 'releaseUrl']) {
  assert.ok(updateCheck.includes(field), `manifest field ${field}`);
}

// Signing secrets must not be in repo files (workflow checked separately if present)
assert.ok(!gradle.includes('storePassword "'), 'no hardcoded store password in build.gradle');

// --- 趨勢濾網：強勢多頭排列判定 ---
assert.equal(isStrongUptrend(110, 105, 100, 90), true);
assert.equal(isStrongUptrend(104, 105, 100, 90), false, 'close below MA5 is not strong uptrend');
assert.equal(isStrongUptrend(110, 105, 106, 90), false, 'MA5 below MA20 is not bullish alignment');
assert.equal(isStrongUptrend(110, 105, 100, null), false, 'missing MA60 is not strong uptrend');

// --- KD 降權：強勢多頭 + 超買，空方只降到中性（0），永不變多方加分 ---
// K 在 D 下 + 死亡交叉 + 超買：原權重 -8-5-6=-19，降權後歸零
assert.equal(kdScoreContribution(85, 88, 90, 87, true), 0, 'bearish KD downgraded to neutral in strong uptrend');
assert.ok(kdScoreContribution(85, 88, 90, 87, true) <= 0, 'downgrade never becomes bullish');
// 同條件不在強勢多頭排列：照原權重扣分
assert.equal(kdScoreContribution(85, 88, 90, 87, false), -19, 'no downgrade outside strong uptrend');
// K 在 D 上（原本多方）：正分保留、超買照扣，不因降權放大（8-5=3）
assert.equal(kdScoreContribution(85, 80, 82, 81, true), 3, 'bullish KD kept as-is, overbought still deducted');
// 未進超買區不降權：K 在 D 下照扣
assert.equal(kdScoreContribution(70, 75, 72, 74, true), -8, 'no downgrade below overbought zone');
// 低檔超賣不受影響
assert.equal(kdScoreContribution(15, 18, 16, 17, true), -3, 'oversold unchanged');

// --- 量價背離：只在明確情境觸發 ---
const mkBar = (i, close, volume, high = close + 1) => ({
  date: `202602${String((i % 28) + 1).padStart(2, '0')}`,
  open: close, high, low: close - 1, close, volume,
});
// 20 日高 + 量低於前 5 日均量 -> thinHigh
const thinHighBars = Array.from({ length: 25 }, (_, i) => mkBar(i, 100 + i * 0.1, 1000));
thinHighBars[24] = mkBar(24, 110, 500, 111);
assert.equal(volumeDivergenceAt(thinHighBars, 24)?.kind, 'thinHigh', '20d high with volume below 5d avg');
// 同樣創高但量放大 -> 不觸發
const strongVolBars = [...thinHighBars];
strongVolBars[24] = mkBar(24, 110, 2000, 111);
assert.equal(volumeDivergenceAt(strongVolBars, 24), null, 'new high on expanding volume is not divergence');
// 量縮但沒創高 -> 不觸發
const noHighBars = Array.from({ length: 25 }, (_, i) => mkBar(i, 100, 1000));
noHighBars[10] = mkBar(10, 130, 1000, 131);
noHighBars[24] = mkBar(24, 101, 400, 102);
assert.equal(volumeDivergenceAt(noHighBars, 24), null, 'thin volume without new high is not divergence');
// 連兩日創高、量連兩日遞減 -> twoHighs
const twoHighBars = Array.from({ length: 25 }, (_, i) => mkBar(i, 100, 1000));
twoHighBars[22] = mkBar(22, 105, 3000, 106);
twoHighBars[23] = mkBar(23, 107, 2000, 108);
twoHighBars[24] = mkBar(24, 109, 1000, 110);
assert.equal(volumeDivergenceAt(twoHighBars, 24)?.kind, 'twoHighs', 'two higher highs with decreasing volume');
// 創高但量只減一天 -> 不算 twoHighs（可能仍符合 thinHigh，兩者分開判）
const oneDayBars = [...twoHighBars];
oneDayBars[23] = mkBar(23, 107, 500, 108);
oneDayBars[24] = mkBar(24, 109, 900, 110);
assert.notEqual(volumeDivergenceAt(oneDayBars, 24)?.kind, 'twoHighs', 'volume down only one day is not twoHighs');
// 盤中未收盤不觸發（量還沒走完）
const liveBars = [...thinHighBars];
liveBars[24] = { ...thinHighBars[24], live: true };
assert.equal(volumeDivergenceAt(liveBars, 24), null, 'live bar never triggers divergence');

// --- 圖例排序：存檔順序、新項目接後、拖曳移動 ---
assert.deepEqual(
  applySavedOrder([{ key: 'ma5' }, { key: 'ma20' }, { key: 'ma60' }], ['ma60', 'ma5']).map(x => x.key),
  ['ma60', 'ma5', 'ma20'],
  'saved order first, new keys appended',
);
assert.deepEqual(applySavedOrder([{ key: 'kd' }], ['gone', 'kd']).map(x => x.key), ['kd'], 'stale saved keys dropped');
assert.deepEqual(reorderKeys(['ma5', 'ma20', 'ma60'], 'ma60', 0), ['ma60', 'ma5', 'ma20'], 'drag to front (left)');
assert.deepEqual(reorderKeys(['ma5', 'ma20', 'ma60'], 'ma5', 99), ['ma20', 'ma60', 'ma5'], 'drag clamped to end');
assert.deepEqual(reorderKeys(['ma5'], 'nope', 0), ['ma5'], 'unknown key is a no-op');

// --- UI 結構守門：決策卡置頂、指標解析手機直式全文顯示、圖例長按拖曳存 localStorage ---
const analysisPane = readFileSync(new URL('../src/views/AnalysisPane.tsx', import.meta.url), 'utf8');
assert.ok(analysisPane.indexOf('<DecisionCard') < analysisPane.indexOf('<StockChart'), 'decision card above chart');
assert.ok(analysisPane.includes('tech-analysis:ma-legend-order'), 'MA legend order persisted');
const indicatorTable = readFileSync(new URL('../src/components/IndicatorTable.tsx', import.meta.url), 'utf8');
assert.ok(!indicatorTable.includes('min-w-[620px]'), 'indicator rows must not use 620px horizontal table on mobile');
assert.ok(indicatorTable.includes('{row.state}') && indicatorTable.includes('{row.direction}') && indicatorTable.includes('{row.stat}'), 'state/direction/stat expected');xplanation text all rendered');
assert.ok(indicatorTable.includes('truncate') && indicatorTable.includes('break-words'), 'collapsed one-line truncate, expanded full wrap (screenshot format)');
const techView = readFileSync(new URL('../src/views/TechAnalysisView.tsx', import.meta.url), 'utf8');
assert.ok(techView.includes('當沖操盤') && !techView.includes('盤中四線'), 'intraday tab renamed to 當沖操盤');
const stockChart = readFileSync(new URL('../src/components/StockChart.tsx', import.meta.url), 'utf8');
assert.ok(stockChart.includes('tech-analysis:chart-layer-order'), 'chart layer legend order persisted');
assert.ok(stockChart.includes('useLongPressDrag'), 'chart legend long-press drag wired');
// 量價背離是觀察層級：文案必須明講不是結論
const gate = readFileSync(new URL('../src/lib/gate.ts', import.meta.url), 'utf8');
assert.ok(gate.includes('量價背離觀察') && gate.includes('不是賣出結論'), 'divergence is observation tier in gate');
assert.ok(gate.includes('高檔中性觀察'), 'KD downgrade wording is neutral, not bullish');


// --- 當沖候選引擎：先分多空、門檻、gap、enter、池篩選 ---
import { assignCandidateSide, evaluateCandidate, scorePoolCandidate, DEFAULT_DAYTRADE_THRESHOLDS } from '../src/lib/daytradeCandidate.ts';
assert.equal(assignCandidateSide({ price: 100, changeRate: 3 }), 'long');
assert.equal(assignCandidateSide({ price: 100, changeRate: -3 }), 'short');
assert.equal(assignCandidateSide({ price: 100, changeRate: 0, averagePrice: 99 }), 'long');
assert.equal(assignCandidateSide({ price: 100, changeRate: null, averagePrice: 101 }), 'short');
assert.equal(assignCandidateSide({ price: 100 }), 'long', 'missing change and average defaults long');
assert.equal(Object.keys(DEFAULT_DAYTRADE_THRESHOLDS).length, 18, '18 thresholds');

const longQuote = {
  price: 104, open: 101, high: 104.5, low: 100.5, averagePrice: 103,
  totalVolume: 20000, yesterdayVolume: 20000,
  outerVolume: 12000, innerVolume: 8000, sidesDate: '20261224', tradeDate: '20261224',
  changeRate: 4, amount: 104 * 20000 * 1000, dayTradeMark: 'A', bid1: 103.5, ask1: 104,
};
const longEnter = evaluateCandidate(longQuote, { elapsedMinutes: 120, marketLongOk: true });
assert.equal(longEnter.side, 'long');
assert.equal(longEnter.status, 'enter', `long all pass enters: ${longEnter.missing.join(',')}`);
assert.ok(longEnter.levels && longEnter.levels.stop < 104 && longEnter.levels.target > 104, 'long plan levels');
// 開盤 guard 內不 enter
assert.equal(evaluateCandidate(longQuote, { elapsedMinutes: 20, marketLongOk: true }).status, 'guard');
// 內外盤缺資料寧缺勿推
const noSides = evaluateCandidate({ ...longQuote, outerVolume: null, innerVolume: null }, { elapsedMinutes: 120, marketLongOk: true });
assert.notEqual(noSides.status, 'enter');
assert.ok(noSides.missing.some(g => g.includes('內外盤')), 'missing sides is a gap');
// 大盤未站上分時均價擋多方；缺指數資料不擋
assert.ok(evaluateCandidate(longQuote, { elapsedMinutes: 120, marketLongOk: false }).missing.some(g => g.includes('大盤與櫃買')));
assert.equal(evaluateCandidate(longQuote, { elapsedMinutes: 120, marketLongOk: null }).status, 'enter');
// 空方：跌幅 >6% 不追空、B 註記不能做空
const shortQuote = {
  price: 96, open: 99, high: 99.5, low: 96, averagePrice: 97.5,
  totalVolume: 20000, yesterdayVolume: 20000,
  outerVolume: 6000, innerVolume: 14000, sidesDate: '20261224', tradeDate: '20261224',
  changeRate: -4, amount: 96 * 20000 * 1000, dayTradeMark: 'A', bid1: 95.9, ask1: 96,
};
assert.equal(evaluateCandidate(shortQuote, { elapsedMinutes: 120 }).status, 'enter', 'short all pass enters');
const chaseShort = evaluateCandidate({ ...shortQuote, changeRate: -7 }, { elapsedMinutes: 120 });
assert.ok(chaseShort.missing.some(g => g.includes('不追空')), 'drop over 6% no chase');
assert.ok(evaluateCandidate({ ...shortQuote, dayTradeMark: 'B' }, { elapsedMinutes: 120 }).missing.some(g => g.includes('只能先買後賣')));

// 池篩選：21 根、前日金額/振幅/量比/5日20日漲幅全過才有分數
const mkDaily = (i, close, volume, high = close * 1.04, low = close * 0.96) => ({
  date: `202611${String(i + 1).padStart(2, '0')}`, open: close, high, low, close, volume,
});
const poolBars = Array.from({ length: 25 }, (_, i) => mkDaily(i, 90 + i, 10000));
poolBars[24] = mkDaily(24, 114, 30000, 120, 108);
const poolScore = scorePoolCandidate(poolBars);
assert.ok(poolScore && poolScore.score > 0, 'active candidate scored');
assert.equal(scorePoolCandidate(poolBars.slice(0, 20)), null, 'under 21 bars rejected');
const flatBars = Array.from({ length: 25 }, (_, i) => mkDaily(i, 100, 10000, 101, 99));
assert.equal(scorePoolCandidate(flatBars), null, 'low amplitude/turnover rejected');

// --- AI 自動切換：輪替順序、成功切換、全失敗彙總、無金鑰 ---
import { rotationOrder, runWithAiFallback } from '../src/lib/aiRotation.ts';
const aiKeys = { agnesKey: 'a', groqKey: '', cohereKey: 'c', nvidiaKey: 'n' };
assert.deepEqual(rotationOrder('cohere', aiKeys), ['cohere', 'agnes', 'nvidia'], 'selected first, only filled');
assert.deepEqual(rotationOrder('groq', aiKeys), ['agnes', 'cohere', 'nvidia'], 'unfilled selected skipped');
const tried = [];
const rotated = await runWithAiFallback('agnes', aiKeys, async (source) => {
  tried.push(source);
  if (source === 'agnes') throw new Error('quota');
  return 'ok';
});
assert.equal(rotated.source, 'cohere');
assert.deepEqual(tried, ['agnes', 'cohere']);
assert.deepEqual(rotated.failedBefore, ['agnes']);
await assert.rejects(
  runWithAiFallback('agnes', aiKeys, async () => { throw new Error('down'); }),
  /AI 全部失敗.*Agnes.*Cohere.*NVIDIA/,
  'full round failure lists each provider',
);
await assert.rejects(
  runWithAiFallback('agnes', { agnesKey: '', groqKey: '', cohereKey: '', nvidiaKey: '' }, async () => 'x'),
  /尚未填入金鑰/,
  'no keys guidance',
);
const aiSource = readFileSync(new URL('../src/lib/ai.ts', import.meta.url), 'utf8');
assert.ok(!aiSource.includes("'platform'"), 'platform source removed from ai.ts');
const configCore = readFileSync(new URL('../src/store/configCore.ts', import.meta.url), 'utf8');
assert.ok(configCore.includes('dayTradeNotify: true'), 'day-trade notify default on');
console.log('daytrade candidate + ai rotation tests ok');

console.log('all tests passed');

// Changelog single source: About reads src/changelog.json, pipeline auto-generates entries
{
  const changelog = JSON.parse(readFileSync(new URL('../src/changelog.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(changelog) && changelog.length === 1, 'changelog only latest');
  for (const e of changelog) {
    assert.ok(/^\d+\.\d+\.\d{2}$/.test(e.version), `changelog version format ${e.version}`);
    assert.ok(Array.isArray(e.notes) && e.notes.length > 0, `changelog notes ${e.version}`);
  }
  const versions = changelog.map((e) => e.version);
  assert.deepEqual(versions, [...versions].sort().reverse(), 'changelog newest first');
  assert.ok(about.includes("from '../changelog.json'"), 'AboutDialog reads changelog.json');
  assert.ok(!about.includes('LATEST_UPDATE'), 'no hand-written latest update list');
  for (const kw of ['檢查更新', '60 根', '當沖候選池']) {
    assert.ok(about.includes(kw), `plugin description mentions ${kw}`);
  }
}

// About 簡潔守門：只顯示最近一版、說明條列不寫文章
const changelog = JSON.parse(readFileSync(new URL('../src/changelog.json', import.meta.url), 'utf8'));
assert.equal(changelog.length, 1, 'changelog only latest version');
assert.ok(changelog[0].notes.length <= 5 && changelog[0].notes.every((n) => n.length <= 60));
assert.ok(about.includes('.slice(0, 1)'), 'About shows latest changelog only');
assert.ok(about.split('\n').every((l) => l.trim().length <= 160), 'About no article-length lines');

// --- 黃金選股：組合全部/任一/關閉 ---
import { evalGoldenCombo, DEFAULT_GOLDEN_COMBO } from '../src/lib/golden.ts';
const gp = { gm:true, opg:false, pb:false, nm:false, pe:false, epsmin:true, vol:true, tangle:true, inst:true, cap:true, epsavg:true, roe:false, revhigh:true, core:false };
assert.equal(evalGoldenCombo(DEFAULT_GOLDEN_COMBO, gp), true, 'default groups any + singles all');
assert.equal(evalGoldenCombo(DEFAULT_GOLDEN_COMBO, { ...gp, gm:false }), false, 'cheap group none fails');
assert.equal(evalGoldenCombo({ ...DEFAULT_GOLDEN_COMBO, disabled:['gm','opg','pb','nm','pe'] }, { ...gp, gm:false }), true, 'closed group ignored');
assert.equal(evalGoldenCombo({ overall:'any', disabled:[], nodes:[{kind:'cond',id:'gm'},{kind:'cond',id:'vol'}] }, { gm:false, vol:true }), true, 'overall any');
assert.equal(evalGoldenCombo({ overall:'all', disabled:[], nodes:[{kind:'group',id:'x',mode:'all',ids:['gm','vol']}] }, { gm:true, vol:false }), false, 'group all');
const goldenPane = readFileSync(new URL('../src/views/GoldenPane.tsx', import.meta.url), 'utf8');
assert.ok(goldenPane.includes('px-[5px]') && goldenPane.includes('space-y-[5px]'), 'golden cards 5px margin');
assert.ok(goldenPane.includes('變成任一成立') && goldenPane.includes('拆開') && goldenPane.includes('關閉整組'), 'combo editor controls');
const techViewGolden = readFileSync(new URL('../src/views/TechAnalysisView.tsx', import.meta.url), 'utf8');
assert.ok(techViewGolden.indexOf('當沖操盤') < techViewGolden.indexOf('黃金選股'), 'golden tab right of day-trade');
const goldenSnap = readFileSync(new URL('../src/data/goldenSnapshot.ts', import.meta.url), 'utf8');
assert.ok(!goldenSnap.includes('golden-screener') && goldenSnap.includes('ai-company-releases/main/golden-snapshot.json') && goldenSnap.includes('tech-analysis-app/main/docs/data/snapshot.json'), 'snapshot urls moved into tech-analysis');
assert.ok(goldenSnap.includes('FinMind') && goldenSnap.includes("'download'") && goldenSnap.includes("'parse'"), 'segmented background update, FinMind shared');
console.log('golden tests ok');

// 1.0.26 守門：黃金更新鈕拿掉、快照雙來源、決策標籤五色統一
{
  const fs=await import('node:fs');
  const gp=fs.readFileSync('src/views/GoldenPane.tsx','utf8');
  const gs=fs.readFileSync('src/data/goldenSnapshot.ts','utf8');
  const gate=fs.readFileSync('src/lib/gate.ts','utf8');
  const dc=fs.readFileSync('src/components/DecisionCard.tsx','utf8');
  if(gp.includes('>更新</button>'))throw new Error('golden update button must be removed');
  if(!gs.includes('allSettled'))throw new Error('snapshot must try both sources');
  for(const label of ['買進','偏多','觀望','偏空','賣出'])if(!gate.includes(label))throw new Error('missing tag '+label);
  if(!gp.includes('DecisionTag')||!dc.includes('DecisionTag'))throw new Error('tag must be shared');
  console.log('decision-tag guard ok');
}

// 黃金回補守門：額度預算、每檔 3 請求、checkpoint、發布不丟進度
{
  const py = readFileSync(new URL('../pipeline/golden_snapshot.py', import.meta.url), 'utf8');
  const wf = readFileSync(new URL('../pipeline/golden-snapshot.workflow.yml', import.meta.url), 'utf8');
  assert.ok(!py.includes('TaiwanStockBalanceSheet'), 'ROE derived, no balance-sheet request');
  assert.ok(py.includes('MAIN_PARTS = ("core", "price", "inst")'), 'main backfill is 3 requests per stock');
  assert.ok(py.includes('GOLDEN_FIN_REQUESTS') && py.includes('"570" if token else "285"'), 'quota-aware request budget');
  assert.ok(py.includes('ThreadPoolExecutor') && py.includes('save_state(state)'), 'parallel + checkpoint');
  assert.ok(py.includes('fallback_universe'), 'universe fallback keeps backfill moving');
  assert.ok(wf.includes('GOLDEN_FIN_LIMIT: "220"'), 'batch limit raised to 220');
  assert.ok(wf.includes('cron: "30 14 * * 1-5"'), 'golden snapshot weekdays 22:30 Taipei');
  assert.ok(wf.includes('if: always()') && wf.includes('git pull --rebase'), 'publish always + push retry');
  console.log('golden backfill guard ok');
}

// --- v1.0.29 截圖驗收修正（靜態檢查） ---
{
  const intraday = readFileSync(new URL('../src/views/IntradayFourPane.tsx', import.meta.url), 'utf8');
  assert.ok(intraday.includes('removeWatchlistStock(stock.market, stock.symbol)'), 'watch row remove persists platform watchlist');
  assert.ok(intraday.includes('renderRow(stock, true)'), 'every watch row removable');
  assert.ok(!intraday.includes('四條線怎麼算'), 'old four-line explanation removed');
  assert.ok(intraday.includes('<details className="mx-1 mb-1') && intraday.includes('現在怎麼看'), 'advice collapsible default closed');
  assert.ok(intraday.includes('DayTradeScanPane') && intraday.includes("'候選池'") && !intraday.includes('全市場候選'), 'candidate pool restored, toggle renamed, watch list default');
  assert.ok(!/isUS\([^)]*\) \? colors\.chart\.mintGreen/.test(intraday), 'US colors not flipped');
  const checkCard = readFileSync(new URL('../src/components/DayTradeCheckCard.tsx', import.meta.url), 'utf8');
  assert.ok(checkCard.includes('<details') && checkCard.includes('當沖條件'), 'day-trade conditions collapsible default closed');
  const golden = readFileSync(new URL('../src/views/GoldenPane.tsx', import.meta.url), 'utf8');
  assert.ok(golden.includes('w-[4.2rem] shrink-0 truncate'), 'golden name fixed column so tag aligns');
  const tag = readFileSync(new URL('../src/components/DecisionTag.tsx', import.meta.url), 'utf8');
  assert.ok(tag.includes('w-[3.4rem]'), 'decision tag fixed width');
  const settings = readFileSync(new URL('../src/components/SettingsDialog.tsx', import.meta.url), 'utf8');
  assert.ok(settings.indexOf('當沖通知') < settings.indexOf('AI 來源'), 'notify toggle first in settings');
  assert.ok(settings.includes('dayTradeNotify: form.dayTradeNotify !== false'), 'notify toggle persisted on save');
  const notify = readFileSync(new URL('../src/data/daytradeNotify.ts', import.meta.url), 'utf8');
  assert.ok(notify.includes('getConfig().dayTradeNotify === false'), 'notify scan reads toggle');
}
{
  const mf = readFileSync(new URL('../src/lib/marketFormat.ts', import.meta.url), 'utf8');
  assert.ok(mf.includes("return { up: 'cherryRed', down: 'mintGreen' }"), 'Taiwan colors for all markets');
  const aiCard = readFileSync(new URL('../src/components/AiVerdictCard.tsx', import.meta.url), 'utf8');
  assert.ok(!aiCard.includes('綠漲紅跌') && !aiCard.includes('us ?'), 'AI card no US color flip');
}
