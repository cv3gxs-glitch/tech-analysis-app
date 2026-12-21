import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sma, ema, calcRSI, calcMACD, calcBoll, calcKD } from '../src/lib/indicators.ts';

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
assert.ok(about.includes(`PLUGIN_VERSION = '${pkg.version}'`), 'AboutDialog version matches package.json');
assert.ok(/versionCode \d+/.test(gradle));
// Version format a.b.cd (e.g. 1.0.02); pipeline auto-bumps, so don't hard-code the value
assert.ok(/^\d+\.\d+\.\d{2}$/.test(pkg.version), 'version format a.b.cd');

// Author is 平平凡人 everywhere (bare 平凡人 without the leading 平 is wrong)
assert.ok(about.includes("PLUGIN_AUTHOR = '平平凡人'"), 'AboutDialog author');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
assert.ok(readme.includes('作者：平平凡人'), 'README author');
for (const [name, text] of [['AboutDialog', about], ['README', readme]]) {
  assert.ok(!/(?<!平)平凡人/.test(text), `${name} has no bare 平凡人`);
}

// Update check reads the public gist manifest, not the private repo Releases API
const updateCheck = readFileSync(new URL('../src/lib/updateCheck.ts', import.meta.url), 'utf8');
assert.ok(updateCheck.includes('gist.githubusercontent.com/cv3gxs-glitch/84f29c8e3da960aee503ecee97790806/raw/tech-analysis-app.json'), 'gist manifest URL');
assert.ok(!updateCheck.includes('api.github.com'), 'no GitHub Releases API');
for (const field of ['versionName', 'apkUrl', 'releaseUrl']) {
  assert.ok(updateCheck.includes(field), `manifest field ${field}`);
}

// Signing secrets must not be in repo files (workflow checked separately if present)
assert.ok(!gradle.includes('storePassword "'), 'no hardcoded store password in build.gradle');

console.log('all tests passed');
