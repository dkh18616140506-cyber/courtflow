// 演示流程测试：按参赛帖“5 步体验”在真浏览器里走一遍示例局，并检查界面细节。不调用云端（示例局只在本机运行）。
// 用法：node 演示流程测试.mjs [--origin 地址] [--label 名称]
// 输出：证据\<名称>\演示流程结果.json 和截图；有项没过时退出码为 1。
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const ORIGIN = option('--origin', 'https://courtflow-c9b2fz63e3p.qoder.zone').replace(/\/$/, '');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '证据', option('--label', '演示流程'));
const DOWNLOADS = path.join(OUT, 'downloads');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launch() {
  let exe; for (const file of CHROME) { try { await fs.access(file); exe = file; break; } catch { /* next */ } }
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'courtflow-demo-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  let port; let wsPath;
  for (let i = 0; i < 100 && !port; i += 1) { try { [port, wsPath] = (await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split('\n'); } catch { await sleep(100); } }
  const socket = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  let seq = 0; const pending = new Map(); const listeners = new Set();
  socket.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } else for (const l of listeners) l(m);
  });
  const send = (method, params = {}, sessionId) => { const id = ++seq; socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); return new Promise((resolve, reject) => pending.set(id, { resolve, reject })); };
  const close = () => { try { socket.close(); } catch { /* closed */ } try { execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' }); } catch { proc.kill(); } };
  return { send, listeners, close };
}

async function main() {
  await fs.mkdir(DOWNLOADS, { recursive: true });
  const browser = await launch();
  const report = { origin: ORIGIN, checkedAt: new Date().toISOString(), 宽度: {}, 演示: {}, 结论: {} };
  const errors = [];
  try {
    const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => browser.send(method, params, sessionId);
    browser.listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') errors.push(String(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 200));
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
    });
    await send('Runtime.enable'); await send('Page.enable');
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS, browserContextId });
    const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
    const waitFor = async (expression, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(expression).catch(() => false)) return Date.now() - t; await sleep(150); } return null; };
    const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'png' }); await fs.writeFile(path.join(OUT, name), Buffer.from(data, 'base64')); return name; };
    const metrics = (width, height, mobile) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile });
    const goHome = async () => { await send('Page.navigate', { url: `${ORIGIN}/` }); return waitFor(`document.querySelector('.create-submit') !== null`, 25000); };
    const btn = (text) => `[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(text)}))`;

    // 一、不同宽度：横向溢出、规则短语不断行、首页按钮不孤字
    const NOWRAP = ['14平追2', '17封顶', '20平追2', '30封顶'];
    const layoutProbe = `(() => {
      const lines = (needle) => { const out = []; const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(needle); if (i < 0) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + needle.length); const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))); out.push(tops.size); } return out; };
      const hero = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('一键体验'));
      let lastLineChars = null;
      if (hero) { const walker = document.createTreeWalker(hero, NodeFilter.SHOW_TEXT); const chars = []; let n; while ((n = walker.nextNode())) for (let i = 0; i < n.data.length; i += 1) { if (!n.data[i].trim()) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const rect = r.getBoundingClientRect(); if (rect.width) chars.push({ ch: n.data[i], top: Math.round(rect.top) }); } const textChars = chars.filter((c) => c.ch !== '→'); if (textChars.length) { const lastTop = textChars[textChars.length - 1].top; lastLineChars = textChars.filter((c) => Math.abs(c.top - lastTop) < 4).length; } }
      return { 横向溢出像素: document.documentElement.scrollWidth - innerWidth, 短语断行: Object.fromEntries(${JSON.stringify(NOWRAP)}.map((t) => [t, lines(t)])), 首页按钮末行字数: lastLineChars };
    })()`;
    for (const [w, h, mobile] of [[360, 780, true], [390, 844, true], [430, 932, true], [1280, 900, false]]) {
      await metrics(w, h, mobile);
      await goHome();
      await sleep(400);
      report.宽度[w] = { ...(await ev(layoutProbe)), 截图: await shot(`宽度${w}-首页.png`) };
    }

    // 二、演示流程（390px）
    await metrics(390, 844, true);
    await goHome();
    await ev(`${btn('一键体验')}.click()`);
    report.演示.进入示例局毫秒 = await waitFor(`document.querySelector('.room-banner') !== null`, 10000);
    report.演示.上场极差文字 = await ev(`[...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && /场$/.test(e.textContent.trim()) && e.closest('.card, section')?.textContent.includes('上场极差')).map((e) => e.textContent.trim()).slice(0, 2)`);
    await shot('演示-对阵页.png');
    const openFirstPending = `(() => { const card = document.querySelector('.match-card.status-pending'); if (!card) return null; card.scrollIntoView({ block: 'center', behavior: 'instant' }); card.click(); return card.querySelector('.match-meta')?.textContent ?? ''; })()`;
    const scores = `[...document.querySelectorAll('.scoring-modal .giant-score')].map((e) => e.textContent.trim())`;
    report.演示.打开的场次 = await ev(openFirstPending);
    await waitFor(`document.querySelector('.scoring-modal .score-plus') !== null`, 5000);
    // 像真人一样一下一下点：每下之间留时间给页面刷新，不连点
    const tapPlus = async (team) => { await ev(`document.querySelectorAll('.scoring-modal .score-plus')[${team}].click()`); await sleep(180); };
    for (let i = 0; i < 13; i += 1) { await tapPlus(0); await tapPlus(1); }
    await tapPlus(0);
    report.演示.打到14比13 = await ev(scores);
    await tapPlus(0);
    report.演示.终局倒计时出现 = Boolean(await waitFor(`document.querySelector('.auto-save-bar') !== null`, 3000));
    report.演示.终局比分 = await ev(scores);
    await shot('演示-终局倒计时.png');
    await ev(`${btn('点此撤销')}?.click()`);
    await sleep(2600);
    report.演示.点撤销后比分 = await ev(scores);
    report.演示.撤销后未自动保存 = await ev(`document.querySelector('.scoring-modal') !== null && document.querySelector('.auto-save-bar') === null`);
    await ev(`document.querySelector('.scoring-modal .icon-button').click()`);
    await sleep(400);
    await ev(openFirstPending);
    await waitFor(`document.querySelector('.scoring-modal .giant-score') !== null`, 5000);
    report.演示.关闭重开后比分 = await ev(scores);
    await send('Page.reload');
    await waitFor(`document.querySelector('.room-banner') !== null`, 20000);
    await sleep(500);
    await ev(openFirstPending);
    await waitFor(`document.querySelector('.scoring-modal .giant-score') !== null`, 5000);
    report.演示.刷新重开后比分 = await ev(scores);
    await shot('演示-刷新后草稿.png');
    await ev(`document.querySelector('.scoring-modal .icon-button').click()`);
    await sleep(300);

    // 三、底部导航图标与深色模式
    report.演示.底部导航图标数 = await ev(`document.querySelectorAll('.bottom-nav button svg').length`);
    await ev(`document.querySelector('.theme-button').click()`);
    await sleep(500);
    report.演示.深色选中态 = await ev(`(() => { const a = document.querySelector('.segmented .active'); if (!a) return null; const s = getComputedStyle(a); return { 背景: s.backgroundColor, 文字: s.color }; })()`);
    await shot('演示-深色模式.png');

    // 四、导出快照默认不带机密
    await ev(`[...document.querySelectorAll('.bottom-nav button')].find((b) => b.textContent.includes('记录')).click()`);
    await waitFor(`${btn('导出球局 JSON 快照')} !== undefined`, 5000);
    await shot('演示-记录页.png');
    await ev(`${btn('导出球局 JSON 快照')}.click()`);
    let exported = null;
    for (let i = 0; i < 40 && !exported; i += 1) { await sleep(250); const files = (await fs.readdir(DOWNLOADS)).filter((f) => f.endsWith('.json')); if (files.length) exported = path.join(DOWNLOADS, files[0]); }
    if (exported) { const data = JSON.parse(await fs.readFile(exported, 'utf8')); report.演示.导出快照 = { 文件: path.basename(exported), 含房主令牌: 'ownerToken' in data || JSON.stringify(data).includes('"ownerToken"'), 含隐藏等级: 'levels' in data }; }
    else report.演示.导出快照 = '没有捕获到下载文件';
  } finally {
    report.控制台报错 = errors;
    const d = report.演示;
    report.结论 = {
      各宽度无横向溢出: Object.values(report.宽度).every((x) => x.横向溢出像素 <= 0),
      规则短语不断行: Object.values(report.宽度).every((x) => Object.values(x.短语断行).flat().every((n) => n === 1)),
      首页按钮不孤字: Object.values(report.宽度).every((x) => x.首页按钮末行字数 === null || x.首页按钮末行字数 >= 2),
      上场极差不显示小于等于0: !(d.上场极差文字 ?? []).some((t) => t.includes('≤ 0')),
      撤销退回上一分: JSON.stringify(d.点撤销后比分) === JSON.stringify(['14', '13']),
      撤销后不自动保存: d.撤销后未自动保存 === true,
      草稿关闭重开保留: JSON.stringify(d.关闭重开后比分) === JSON.stringify(d.点撤销后比分),
      草稿刷新后保留: JSON.stringify(d.刷新重开后比分) === JSON.stringify(d.点撤销后比分),
      底部导航四个图标: d.底部导航图标数 === 4,
      导出快照不含机密: typeof d.导出快照 === 'object' && !d.导出快照.含房主令牌 && !d.导出快照.含隐藏等级,
      控制台零报错: errors.length === 0,
    };
    await fs.writeFile(path.join(OUT, '演示流程结果.json'), JSON.stringify(report, null, 2));
    browser.close();
  }
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = Object.values(report.结论).every(Boolean) ? 0 : 1;
}

main().catch((error) => { console.error(error); process.exitCode = 2; });
