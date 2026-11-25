import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = process.cwd();
const outputDir = path.join(root, 'evidence', 'step03_ui');
const downloadDir = path.join(outputDir, 'downloads');
await fs.mkdir(downloadDir, { recursive: true });
for (const file of await fs.readdir(downloadDir)) await fs.unlink(path.join(downloadDir, file));

const target = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' }).then((response) => response.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
let sequence = 0;
const pending = new Map();
const runtimeErrors = [];
const consoleErrors = [];
const cloudRequests = [];
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  }
  if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails);
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') consoleErrors.push(message.params.entry.text);
  if (message.method === 'Network.requestWillBeSent' && message.params.request.url.includes('/functions/')) cloudRequests.push(message.params.request.url);
});
function send(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(expression, timeout = 12000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await sleep(80);
  }
  const debug = await evaluate(`({ url: location.href, text: document.body?.textContent.slice(0, 600), html: document.querySelector('#root')?.innerHTML.slice(0, 300) })`);
  throw new Error(`Timed out: ${expression}\n${JSON.stringify(debug)}\n${JSON.stringify(runtimeErrors.slice(-2))}`);
}
async function clickText(text, selector = 'button') {
  const clicked = await evaluate(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.textContent.replace(/\\s+/g, ' ').trim().includes(${JSON.stringify(text)}) && !element.disabled);
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) {
    const debug = await evaluate(`({ url: location.href, text: document.body?.textContent.slice(0, 500), buttons: [...document.querySelectorAll('button')].map((button) => button.textContent.trim()).slice(0, 30) })`);
    throw new Error(`Button not found: ${text}\n${JSON.stringify(debug)}\n${JSON.stringify(runtimeErrors.slice(-2))}`);
  }
  await sleep(80);
}
async function screenshot(name, fullPage = false) {
  let clip;
  if (fullPage) {
    const metrics = await send('Page.getLayoutMetrics');
    clip = { x: 0, y: 0, width: Math.min(metrics.cssContentSize.width, 520), height: metrics.cssContentSize.height, scale: 1 };
  }
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage, ...(clip ? { clip } : {}) });
  await fs.writeFile(path.join(outputDir, `${name}.png`), Buffer.from(result.data, 'base64'));
}
async function setViewport(width, height = 844) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
}
async function navigate(url) {
  await send('Page.navigate', { url });
  await waitFor(`document.readyState === 'complete' && document.querySelector('.app-shell')`);
  await sleep(200);
}
async function scoreToFifteenThirteen() {
  for (let index = 0; index < 13; index += 1) {
    await evaluate(`document.querySelectorAll('.score-plus')[1].click()`);
    await sleep(22);
  }
  assert.equal(await evaluate(`document.querySelectorAll('.giant-score')[1].textContent`), '13');
  await clickText('A 队到 15');
  await waitFor(`document.querySelector('.auto-save-bar')?.textContent.includes('15:13')`);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');
await send('Log.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir, eventsEnabled: true });
await setViewport(390);
await navigate('http://127.0.0.1:4173/');
await evaluate(`localStorage.clear(); location.reload()`);
await waitFor(`document.querySelector('.hero-button')`);
const results = { version: '1.0.0', baseUrl: 'http://127.0.0.1:4173/', checks: {}, viewports: {}, screenshots: [] };

results.checks.home = await evaluate(`({ title: document.title, logo: Boolean(document.querySelector('.brand svg')), tabs: [...document.querySelectorAll('.bottom-nav button')].map((button) => button.textContent.trim()), externalImages: [...document.images].filter((image) => !image.src.startsWith(location.origin)).length })`);
assert.deepEqual(results.checks.home.tabs, ['建建局', '对对阵', '排排名', '记记录']);
assert.equal(results.checks.home.externalImages, 0);
await screenshot('01-home-390');
results.screenshots.push('01-home-390.png');

await clickText('一键体验：高校社团周五 8 人局');
await waitFor(`document.querySelectorAll('.match-card').length === 14`);
results.checks.demo = await evaluate(`({ matches: document.querySelectorAll('.match-card').length, finished: document.querySelectorAll('.match-card.status-finished').length, room: document.querySelector('.room-code strong').textContent, avatars: document.querySelectorAll('.match-card svg').length })`);
assert.deepEqual(results.checks.demo, { matches: 14, finished: 3, room: '0008', avatars: 56 });
assert.equal(cloudRequests.length, 0, 'Demo must not depend on backend requests');
await screenshot('02-demo-matches-390');
results.screenshots.push('02-demo-matches-390.png');

await evaluate(`document.querySelector('.match-card.status-pending').click()`);
await waitFor(`document.querySelector('.scoring-modal')`);
await scoreToFifteenThirteen();
await screenshot('03-score-countdown-390');
results.screenshots.push('03-score-countdown-390.png');
await clickText('点此撤销');
assert.equal(await evaluate(`Boolean(document.querySelector('.auto-save-bar'))`), false);
assert.deepEqual(await evaluate(`[...document.querySelectorAll('.giant-score')].map((element) => element.textContent)`), ['0', '0']);
results.checks.countdownCancel = true;
await scoreToFifteenThirteen();
await waitFor(`!document.querySelector('.scoring-modal')`, 5000);
await waitFor(`document.querySelectorAll('.match-card.status-finished').length === 4`);
assert.equal(await evaluate(`[...document.querySelectorAll('.match-card.status-finished .match-score')].some((element) => element.textContent.includes('15:13'))`), true);
results.checks.autoSubmit = { finalScore: '15:13', finishedMatches: 4 };

await clickText('排名', '.bottom-nav button');
await waitFor(`document.querySelector('.standings-card')`);
results.checks.rankings = await evaluate(`({ rows: document.querySelectorAll('.standing-row').length, awards: [...document.querySelectorAll('.award-card strong')].map((element) => element.textContent), finishedLabel: document.querySelector('.standings-card .pill').textContent })`);
assert.equal(results.checks.rankings.rows, 8);
assert.equal(results.checks.rankings.finishedLabel, '4 场已完赛');
assert.equal(results.checks.rankings.awards.every(Boolean), true);
await clickText('一键生成赛后战报长图');
await waitFor(`document.querySelector('.poster-preview canvas')`);
await sleep(250);
results.checks.poster = await evaluate(`(() => { const canvas = document.querySelector('.poster-preview canvas'); return { width: canvas.width, height: canvas.height, nonEmpty: canvas.toDataURL().length > 10000 }; })()`);
assert.equal(results.checks.poster.width, 720);
assert.equal(results.checks.poster.nonEmpty, true);
await screenshot('04-poster-390');
results.screenshots.push('04-poster-390.png');
await clickText('下载高清 PNG');
await waitFor(`document.querySelector('.poster-modal')`);
let posterFiles = [];
for (let attempt = 0; attempt < 50; attempt += 1) {
  posterFiles = (await fs.readdir(downloadDir)).filter((file) => file.endsWith('.png'));
  if (posterFiles.length) break;
  await sleep(100);
}
assert.equal(posterFiles.length, 1);
results.checks.poster.download = posterFiles[0];
await evaluate(`window.__copiedText = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.__copiedText = text; } } })`);
await clickText('复制文字战报发微信群');
assert.match(await evaluate('window.__copiedText'), /由 CourtFlow 公平排阵与赛后战报生成/);
results.checks.poster.textReportCopied = true;
await evaluate(`document.querySelector('[aria-label="关闭战报"]').click()`);

await clickText('记录', '.bottom-nav button');
await clickText('复制只读战况分享链接');
const shareUrl = await evaluate('window.__copiedText');
assert.match(shareUrl, /#share=/);
results.checks.shareUrlCreated = true;
await clickText('导出球局 JSON 快照');
let jsonFiles = [];
for (let attempt = 0; attempt < 50; attempt += 1) {
  jsonFiles = (await fs.readdir(downloadDir)).filter((file) => file.endsWith('.json'));
  if (jsonFiles.length) break;
  await sleep(100);
}
assert.equal(jsonFiles.length, 1);
const exported = JSON.parse(await fs.readFile(path.join(downloadDir, jsonFiles[0]), 'utf8'));
assert.equal(exported.room.roomCode, '0008');
assert.equal(JSON.stringify(exported).includes('ownerTokenHash'), false);
assert.equal(typeof exported.ownerToken, 'string');
results.checks.jsonExport = { file: jsonFiles[0], ownerHandoffPreserved: true };

await navigate(shareUrl);
await send('Page.reload', { ignoreCache: true });
await waitFor(`document.querySelector('.app-shell') && document.body.textContent.includes('READ ONLY SHARE')`);
assert.equal(await evaluate(`document.body.textContent.includes('存为本地球局继续打')`), true);
results.checks.shareReadOnly = true;
await clickText('存为本地球局继续打');
await waitFor(`!document.body.textContent.includes('READ ONLY SHARE')`);
results.checks.shareSavedToLocal = true;

await navigate('http://127.0.0.1:4173/');
await send('Page.reload', { ignoreCache: true });
await sleep(500);
await waitFor(`document.querySelector('.bottom-nav button')`);
await clickText('建局', '.bottom-nav button');
await waitFor(`document.querySelector('.hero-button')`);
await evaluate(`window.confirm = () => true`);
await clickText('一键体验：高校社团周五 8 人局');
await waitFor(`document.querySelectorAll('.match-card').length === 14`);
await clickText('势均力敌');
await waitFor(`[...document.querySelectorAll('.schedule-controls .segmented button')].find((button) => button.textContent === '势均力敌')?.classList.contains('active')`);
await clickText('换一批');
await sleep(300);
results.checks.reschedule = { balancePresetActive: true, finishedAfterConfirmedReset: await evaluate(`document.querySelectorAll('.match-card.status-finished').length`) };
assert.equal(results.checks.reschedule.finishedAfterConfirmedReset, 0);

await evaluate(`document.querySelector('.match-card.status-pending').click()`);
await waitFor(`document.querySelector('.scoring-modal')`);
await clickText('A 队到 15');
await waitFor(`!document.querySelector('.scoring-modal')`, 5000);
await evaluate(`document.querySelector('.match-card.status-finished').click()`);
await waitFor(`document.querySelector('.scoring-modal')`);
await clickText('撤回改判');
await waitFor(`!document.querySelector('.scoring-modal')`);
assert.equal(await evaluate(`document.querySelectorAll('.match-card.status-finished').length`), 0);
assert.equal(await evaluate(`document.querySelectorAll('.match-card.status-pending').length`), 14);
results.checks.undoFinished = true;

for (const width of [360, 390, 430, 1280]) {
  await setViewport(width);
  const layout = await evaluate(`({ viewport: innerWidth, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, shellWidth: document.querySelector('.app-shell').getBoundingClientRect().width, mainBottomPadding: parseFloat(getComputedStyle(document.querySelector('.main-content')).paddingBottom), navBottomPadding: parseFloat(getComputedStyle(document.querySelector('.bottom-nav')).paddingBottom) })`);
  assert.equal(layout.documentWidth <= width, true, `Document overflow at ${width}`);
  assert.equal(layout.bodyWidth <= width, true, `Body overflow at ${width}`);
  assert.equal(layout.shellWidth <= 520, true);
  assert.equal(layout.mainBottomPadding >= 120, true);
  assert.equal(layout.navBottomPadding >= 28, true);
  results.viewports[width] = layout;
  if (width === 360) {
    await screenshot('05-matches-360');
    results.screenshots.push('05-matches-360.png');
  }
}
await setViewport(390);
await evaluate(`document.querySelector('[aria-label="切换深色模式"]').click()`);
assert.equal(await evaluate(`document.documentElement.dataset.theme`), 'dark');
await screenshot('06-dark-390');
results.screenshots.push('06-dark-390.png');
await evaluate(`location.reload()`);
await waitFor(`document.querySelector('.app-shell')`);
assert.equal(await evaluate(`document.documentElement.dataset.theme`), 'dark');
assert.equal(await evaluate(`document.querySelectorAll('.match-card').length`), 14);
results.checks.themeAndRefreshPersistence = true;

await clickText('建局', '.bottom-nav button');
await clickText('本机离线球局');
await clickText('填入示范社团接龙');
await waitFor(`document.body.textContent.includes('识别出 9 位球友')`);
await clickText('创建本球局并智能排阵');
await waitFor(`document.querySelectorAll('.match-card').length === 18`);
results.checks.localCreateFromSignup = { players: 9, matches: 18 };
await clickText('记录', '.bottom-nav button');
const jsonPath = path.join(downloadDir, jsonFiles[0]);
const documentNode = await send('DOM.getDocument');
const inputNode = await send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: 'input[type="file"]' });
await send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [jsonPath] });
await waitFor(`document.querySelector('.room-code strong')?.textContent === '0008' && document.querySelectorAll('.match-card.status-finished').length === 4`);
results.checks.jsonImport = { restoredRoom: '0008', restoredFinishedMatches: 4 };
await fs.unlink(jsonPath);

results.checks.runtimeErrors = runtimeErrors;
results.checks.consoleErrors = consoleErrors;
assert.deepEqual(runtimeErrors, []);
assert.deepEqual(consoleErrors, []);
results.ok = true;
results.completedAt = new Date().toISOString();
await fs.writeFile(path.join(outputDir, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
socket.close();
