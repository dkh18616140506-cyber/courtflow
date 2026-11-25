import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const origin = 'https://courtflow-uzm5nb9qlrf.qoder.zone';
const outputDir = 'evidence/step03_ui';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.sequence = 0;
    this.pending = new Map();
    this.errors = [];
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true });
      this.socket.addEventListener('error', reject, { once: true });
    });
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      }
      if (message.method === 'Runtime.exceptionThrown') this.errors.push(message.params.exceptionDetails);
    });
  }
  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async waitFor(expression, timeout = 20000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (await this.evaluate(`Boolean(${expression})`)) return;
      await sleep(100);
    }
    throw new Error(`Timed out: ${expression}; ${await this.evaluate('document.body.textContent.slice(0, 500)')}`);
  }
  async clickText(text, selector = 'button') {
    const clicked = await this.evaluate(`(() => { const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => item.textContent.replace(/\\s+/g, ' ').trim().includes(${JSON.stringify(text)}) && !item.disabled); if (!element) return false; element.click(); return true; })()`);
    assert.equal(clicked, true, `Button not found: ${text}`);
    await sleep(100);
  }
  async navigate(url) {
    await this.send('Page.navigate', { url });
    await sleep(400);
    await this.waitFor(`document.querySelector('.app-shell')`);
  }
  async screenshot(name) {
    const result = await this.send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(`${outputDir}/${name}.png`, Buffer.from(result.data, 'base64'));
  }
}

const version = await fetch('http://127.0.0.1:9222/json/version').then((response) => response.json());
const browser = new Cdp(version.webSocketDebuggerUrl);
await browser.open();
async function createPage() {
  const { browserContextId } = await browser.send('Target.createBrowserContext');
  const target = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const page = new Cdp(`ws://127.0.0.1:9222/devtools/page/${target.targetId}`);
  await page.open();
  await Promise.all([page.send('Page.enable'), page.send('Runtime.enable'), page.send('Network.enable')]);
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  return page;
}

const owner = await createPage();
const guest = await createPage();
const observer = await createPage();
await owner.navigate(`${origin}/`);
await owner.clickText('填入示范社团接龙');
await owner.waitFor(`document.body.textContent.includes('识别出 9 位球友')`);
await owner.evaluate(`document.querySelector('[aria-label="删除陈晨+1"]').click()`);
await owner.waitFor(`document.body.textContent.includes('8/13')`);
await owner.clickText('创建云端房并生成 4 位码');
await owner.waitFor(`document.querySelectorAll('.match-card').length === 14`, 30000);
const roomCode = await owner.evaluate(`document.querySelector('.room-code strong').textContent`);
assert.match(roomCode, /^\d{4}$/);
assert.notEqual(roomCode, '0008');
const result = { roomCode, cloudCreate: { matches: 14, players: 8 }, checks: {} };
await owner.screenshot('07-public-cloud-owner-390');

await guest.navigate(`${origin}/?room=${roomCode}`);
await guest.waitFor(`document.querySelectorAll('.match-card').length === 14`);
assert.equal(await guest.evaluate(`document.body.textContent.includes('排程策略')`), false);
assert.equal(await guest.evaluate(`document.body.textContent.includes('隐藏实力')`), false);
result.checks.guestAutoJoin = { publicOnly: true };
await guest.evaluate(`document.querySelector('.match-card.status-pending').click()`);
await guest.waitFor(`document.querySelector('.scoring-modal')`);
await guest.clickText('我来做裁判');
await guest.waitFor(`document.querySelector('.referee-bar')?.textContent.includes('球友')`);
await guest.screenshot('08-public-guest-referee-390');

await observer.navigate(`${origin}/?room=${roomCode}`);
await observer.waitFor(`document.querySelectorAll('.match-card').length === 14`);
await observer.evaluate(`document.querySelector('.match-card.status-scoring').click()`);
await observer.waitFor(`document.querySelector('.scoring-modal')`);
await observer.waitFor(`document.body.textContent.includes('比分已锁定')`);
assert.equal(await observer.evaluate(`[...document.querySelectorAll('.score-plus')].every((button) => button.disabled)`), true);
result.checks.refereeLockObservedByThirdClient = true;
await owner.waitFor(`document.querySelector('.match-card .pill.blue')`, 10000);
result.checks.ownerPollObservedRefereeLock = true;

await guest.clickText('A 队到 15');
await guest.waitFor(`!document.querySelector('.scoring-modal')`, 6000);
await guest.waitFor(`document.querySelectorAll('.match-card.status-finished').length === 1`);
await owner.waitFor(`document.querySelectorAll('.match-card.status-finished').length === 1`, 12000);
result.checks.cloudScoreAndPolling = { score: '15:0', ownerFinishedMatches: 1 };

await guest.evaluate(`document.querySelector('.match-card.status-pending').click()`);
await guest.waitFor(`document.querySelector('.scoring-modal')`);
await guest.clickText('我来做裁判');
await guest.waitFor(`document.querySelector('.referee-bar')?.textContent.includes('球友')`);
await guest.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
await guest.clickText('A 队到 15');
await guest.waitFor(`!document.querySelector('.scoring-modal')`, 6000);
await guest.waitFor(`document.querySelector('.notice-bar')?.textContent.includes('云端暂时不可用')`);
assert.equal(await guest.evaluate(`document.querySelectorAll('.match-card.status-finished').length`), 2);
assert.equal(await guest.evaluate(`document.querySelector('.runtime-pill').classList.contains('offline')`), true);
result.checks.offlineGuestContinuation = { cachedBeforeOffline: true, localScoreSaved: true, nonBlockingNotice: true };
await guest.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

for (const [name, page] of [['owner', owner], ['guest', guest], ['observer', observer]]) {
  assert.deepEqual(page.errors, [], `${name} runtime errors`);
}
result.ok = true;
result.checkedAt = new Date().toISOString();
await fs.writeFile('evidence/step03_public_ui_result.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
for (const page of [owner, guest, observer]) page.socket.close();
browser.socket.close();
