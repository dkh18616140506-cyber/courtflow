// 线上冒烟测试：用真浏览器（手机宽度 390px）打开线上站点，走一遍“创建云端房 → 球友用 4 位码入房”。
// 用法：
//   node 线上冒烟测试.mjs                 测当前线上版本
//   node 线上冒烟测试.mjs --patch         在浏览器里把线上脚本的 this.fetch 那一行换成正确写法再测（模拟一行修复，不改任何源码）
//   node 线上冒烟测试.mjs --origin <地址>  换测别的地址（如 v1.0.1 上线后复验）
// 输出：同目录 证据\<当前线上|模拟修复后>\ 下的截图和 结果.json。退出码：0 全过；1 有项没过；3 有项要真人手机复验。
// 判定范围：页面有没有把请求发出去、提示在不在屏幕可见范围、按钮有没有被平台角标挡住。
// Qoder Sites 网关不允许自动化工具调用后端（403 BOT_DETECTED），所以云端建房、球友入房成不成功以真人手机实测为准，本脚本不绕过这条限制。
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const ORIGIN = option('--origin', 'https://courtflow-c9b2fz63e3p.qoder.zone').replace(/\/$/, '');
const PATCH = args.includes('--patch');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '证据', option('--label', PATCH ? '模拟修复后' : '当前线上'));
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Cdp {
  constructor(socket) {
    this.socket = socket; this.seq = 0; this.pending = new Map(); this.listeners = new Set();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        message.error ? reject(new Error(`${message.error.message}`)) : resolve(message.result);
      } else for (const listener of this.listeners) listener(message);
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.seq;
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

async function launchBrowser() {
  const exe = await (async () => { for (const file of CHROME) { try { await fs.access(file); return file; } catch { /* next */ } } throw new Error('没有找到 Chrome 或 Edge'); })();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'courtflow-smoke-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  let port; let wsPath;
  for (let i = 0; i < 100 && !port; i += 1) {
    try { [port, wsPath] = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); } catch { await sleep(100); }
  }
  if (!port) throw new Error('浏览器调试端口没有就绪');
  const socket = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const close = () => { try { socket.close(); } catch { /* closed */ } try { execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' }); } catch { proc.kill(); } };
  return { cdp: new Cdp(socket), close };
}

async function openPhonePage(cdp, label) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const log = { label, apiRequests: [], consoleErrors: [], exceptions: [], bundlePatched: null };
  cdp.listeners.add(async (message) => {
    if (message.sessionId !== sessionId) return;
    const { method, params } = message;
    if (method === 'Network.requestWillBeSent' && params.request.url.includes('/functions/v1/app')) {
      log.apiRequests.push({ id: params.requestId, method: params.request.method, path: params.request.url.replace(ORIGIN, ''), status: null });
    } else if (method === 'Network.responseReceived') {
      const request = log.apiRequests.find((item) => item.id === params.requestId);
      if (request) request.status = params.response.status;
    } else if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) {
      log.consoleErrors.push(params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ').slice(0, 300));
    } else if (method === 'Runtime.exceptionThrown') {
      log.exceptions.push(String(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text).slice(0, 300));
    } else if (method === 'Fetch.requestPaused') {
      const body = await send('Fetch.getResponseBody', { requestId: params.requestId });
      const source = body.base64Encoded ? Buffer.from(body.body, 'base64').toString('utf8') : body.body;
      const occurrences = source.split('this.fetch=t,').length - 1;
      const fixed = occurrences === 1 ? source.replace('this.fetch=t,', 'this.fetch=(...q)=>t(...q),') : source;
      log.bundlePatched = occurrences === 1;
      await send('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/javascript; charset=utf-8' }], body: Buffer.from(fixed, 'utf8').toString('base64') });
    }
  });
  await send('Network.enable');
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  // 不改 UA：Qoder Sites 网关不允许自动化工具调用后端（403 BOT_DETECTED）。本脚本只判定“页面有没有把请求发出去、提示看不看得见、按钮有没有被挡”；
  // 云端建房和球友入房成不成功，以真人手机实测为准。
  if (PATCH) await send('Fetch.enable', { patterns: [{ urlPattern: '*/assets/index-*.js', requestStage: 'Response' }] });

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, timeoutMs = 15000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) { if (await evaluate(expression).catch(() => false)) return Date.now() - started; await sleep(200); }
    return null;
  };
  // 像手指一样点：先滚到屏幕中间，再看这个位置最上层是不是按钮本身（被遮挡会如实记下），最后在坐标上按下抬起。
  const tap = async (finder) => {
    const spot = await evaluate(`(async () => { const el = ${finder}; if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); await new Promise((r) => setTimeout(r, 400)); const box = el.getBoundingClientRect(); const x = box.left + box.width / 2; const y = box.top + box.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, covered: !(hit === el || el.contains(hit)), topElement: ${DESCRIBE} }; })()`);
    if (!spot) throw new Error(`没有找到要点的元素：${finder}`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: spot.x, y: spot.y, button: 'left', clickCount: 1 });
    return spot;
  };
  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(path.join(OUT, name), Buffer.from(data, 'base64'));
    return name;
  };
  const navigate = async (url) => { await send('Page.navigate', { url }); return waitFor(`document.querySelector('.topbar') !== null`, 20000); };
  return { log, evaluate, waitFor, tap, shot, navigate };
}

const DESCRIBE = `(hit ? hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (hit.className ? '.' + String(hit.className).trim().split(/\\s+/).join('.') : '') + (hit.getRootNode() !== document ? '（在 shadow 内）' : '') + (hit.closest && !document.querySelector('.app-shell').contains(hit) ? '（不属于本应用）' : '') : '屏幕外')`;
const byText = (text) => `[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(text)}))`;
const NOTICE = `(() => { const el = document.querySelector('.notice-bar'); if (!el) return null; const box = el.getBoundingClientRect(); return { text: el.innerText.replace('×', '').trim(), inViewport: box.bottom > 0 && box.top < innerHeight, topPx: Math.round(box.top) }; })()`;

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const { cdp, close } = await launchBrowser();
  const report = { origin: ORIGIN, mode: PATCH ? '模拟一行修复（浏览器内替换 this.fetch 写法）' : '当前线上原样', checkedAt: new Date().toISOString(), steps: {} };
  try {
    const owner = await openPhonePage(cdp, '房主手机');
    report.steps.打开首页毫秒 = await owner.navigate(`${ORIGIN}/`);
    await owner.waitFor(`document.querySelector('.create-submit') !== null`);

    // 第一步：不填名单，直接点“创建云端房并生成 4 位码”
    const emptyTap = await owner.tap(`document.querySelector('.create-submit')`);
    await sleep(900);
    report.steps.空名单直接点 = { 按钮被遮挡: emptyTap.covered, 按钮位置最上层元素: emptyTap.topElement, 提示: await owner.evaluate(NOTICE), 截图: await owner.shot('01-空名单点创建后-当前屏幕.png') };

    // 第二步：填入示范接龙，改标题便于识别，再点创建
    await owner.tap(byText('填入示范社团接龙'));
    await owner.waitFor(`/^([4-9]|1[0-3])\\//.test(document.querySelector('.count-badge')?.textContent ?? '')`, 5000);
    await owner.evaluate(`(() => { const input = document.querySelector('.create-card .field input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '冒烟测试-可删'); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    const players = await owner.evaluate(`document.querySelector('.count-badge')?.textContent`);
    const createTap = await owner.tap(`document.querySelector('.create-submit')`);
    const tookMs = await owner.waitFor(`document.querySelector('.room-banner') !== null`, 25000);
    await sleep(1200);
    const ownerView = await owner.evaluate(`({ roomCode: document.querySelector('.room-code strong')?.textContent ?? null, statusPill: document.querySelector('.runtime-pill')?.innerText.trim() ?? null, matchCards: document.querySelectorAll('.match-card').length, inviteButtonShown: ${byText('复制邀请链接')} !== undefined })`);
    report.steps.填名单后点创建 = { 名单人数: players, 按钮被遮挡: createTap.covered, 进入对阵页用时毫秒: tookMs, ...ownerView, 提示: await owner.evaluate(NOTICE), 云端请求: owner.log.apiRequests.map(({ method, path: p, status }) => `${method} ${p} → ${status ?? '无响应'}`), 截图: await owner.shot('02-填名单点创建后.png') };

    // 第三步：底部导航是否被平台角标挡住
    report.steps.底部导航遮挡 = await owner.evaluate(`[...document.querySelectorAll('.bottom-nav button')].map((b) => { const box = b.getBoundingClientRect(); const x = box.left + box.width / 2; const y = box.top + box.height * 0.72; const hit = document.elementFromPoint(x, y); return { 按钮: b.textContent.trim().slice(1), 被遮挡: !(hit === b || b.contains(hit)), 最上层元素: ${DESCRIBE} }; })`);

    // 第二步补充：云端没建成时，点提示里的“改建本机离线球局”，确认本机房不带邀请链接
    if (!ownerView.roomCode && await owner.evaluate(`${byText('改建本机离线球局')} !== undefined`)) {
      await owner.tap(byText('改建本机离线球局'));
      const localMs = await owner.waitFor(`document.querySelector('.room-banner') !== null`, 10000);
      await sleep(600);
      const localView = await owner.evaluate(`({ roomCode: document.querySelector('.room-code strong')?.textContent ?? null, statusPill: document.querySelector('.runtime-pill')?.innerText.trim() ?? null, codeHint: document.querySelector('.room-code small')?.textContent ?? null, inviteButtonShown: ${byText('复制邀请链接')} !== undefined, bannerInViewport: (() => { const b = document.querySelector('.room-banner')?.getBoundingClientRect(); return Boolean(b && b.bottom > 0 && b.top < innerHeight); })() })`);
      report.steps.云端失败后改建本机 = { 用时毫秒: localMs, ...localView, 截图: await owner.shot('02b-改建本机后.png') };
    }

    report.steps.平台角标位置 = await owner.evaluate(`(() => { const el = document.querySelector('#qoder-sites-watermark'); if (!el) return '页面上没有 Qoder 角标'; const box = el.getBoundingClientRect(); return { 左: Math.round(box.left), 上: Math.round(box.top), 宽: Math.round(box.width), 高: Math.round(box.height), 距视口底: Math.round(innerHeight - box.bottom), 距视口右: Math.round(innerWidth - box.right), 视口: innerWidth + 'x' + innerHeight }; })()`);

    // 第四步：另一部“手机”（全新浏览器存储）用 4 位码入房
    const cloudCreated = owner.log.apiRequests.some((r) => r.method === 'POST' && r.path.endsWith('/rooms') && r.status === 201);
    if (cloudCreated && ownerView.roomCode) {
      const friend = await openPhonePage(cdp, '球友手机');
      await friend.navigate(`${ORIGIN}/?room=${ownerView.roomCode}`);
      const joinMs = await friend.waitFor(`document.querySelector('.room-banner') !== null`, 20000);
      await sleep(1200);
      const friendView = await friend.evaluate(`({ roomCode: document.querySelector('.room-code strong')?.textContent ?? null, statusPill: document.querySelector('.runtime-pill')?.innerText.trim() ?? null, matchCards: document.querySelectorAll('.match-card').length })`);
      report.steps.球友入房 = { 入房用时毫秒: joinMs, ...friendView, 与房主对阵数一致: friendView.matchCards === ownerView.matchCards, 提示: await friend.evaluate(NOTICE), 云端请求: friend.log.apiRequests.slice(0, 4).map(({ method, path: p, status }) => `${method} ${p} → ${status ?? '无响应'}`), 截图: await friend.shot('03-球友用4位码入房.png') };
    } else {
      report.steps.球友入房 = '跳过：房主这边没有真正在云端建房（没有 POST /rooms → 201）。';
    }
    report.浏览器内脚本已替换 = owner.log.bundlePatched;
    report.控制台报错 = owner.log.consoleErrors;
    report.未捕获异常 = owner.log.exceptions;
    const botBlocked = owner.log.apiRequests.some((r) => r.status === 403);
    report.结论 = {
      页面发出了云端建房请求: owner.log.apiRequests.some((r) => r.method === 'POST' && r.path.endsWith('/rooms')),
      云端建房成功: cloudCreated ? true : botBlocked ? '无法自动判定：自动化浏览器被 Qoder Sites 网关拦截（403），以真人手机实测为准' : false,
      球友入房成功: typeof report.steps.球友入房 === 'object' ? report.steps.球友入房.roomCode === ownerView.roomCode && report.steps.球友入房.与房主对阵数一致 : botBlocked ? '无法自动判定，以真人手机实测为准' : false,
      空名单提示在可见范围内: Boolean(report.steps.空名单直接点.提示?.inViewport),
      建房后提示在可见范围内: report.steps.填名单后点创建.提示 ? report.steps.填名单后点创建.提示.inViewport : true,
      本机房不出现邀请链接: !(String(ownerView.statusPill).includes('本地') && ownerView.inviteButtonShown)
        && !(report.steps.云端失败后改建本机 && report.steps.云端失败后改建本机.inviteButtonShown),
      ...(report.steps.云端失败后改建本机 ? { 改建本机后4位码横幅在屏幕内: report.steps.云端失败后改建本机.bannerInViewport } : {}),
      底部导航零遮挡: report.steps.底部导航遮挡.every((item) => !item.被遮挡),
    };
  } finally {
    await fs.writeFile(path.join(OUT, '结果.json'), JSON.stringify(report, null, 2));
    close();
  }
  console.log(JSON.stringify(report, null, 2));
  const verdicts = Object.values(report.结论);
  process.exitCode = verdicts.every((value) => value === true) ? 0 : verdicts.some((value) => value === false) ? 1 : 3;
}

main().catch((error) => { console.error(error); process.exitCode = 2; });
