#!/usr/bin/env node
// 手机竖屏测试：横屏提示不能变成无法退出的死路，必须提供继续竖屏入口。
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 9200 + Math.floor(Math.random() * 150);
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/').replace(/ /g, '%20');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-'));

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${extra ? '  — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${extra ? '  — ' + extra : ''}`); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--disable-gpu', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });

async function waitPort() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return; } catch {}
    await sleep(300);
  }
  throw new Error('无头浏览器未就绪');
}

let ws, seq = 0;
const pending = new Map();
async function connect() {
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    screenWidth: 390, screenHeight: 844,
    screenOrientation: { type: 'portraitPrimary', angle: 0 },
  });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
  await send('Page.navigate', { url: PAGE_URL });
  for (let i = 0; i < 50; i++) {
    const r = await send('Runtime.evaluate', { expression: 'typeof Game !== "undefined" && typeof Render !== "undefined"', returnByValue: true });
    if (r.result?.result?.value === true) return send;
    await sleep(200);
  }
  throw new Error('页面脚本未就绪');
}

const evalIn = (send, expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  .then(r => { if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text); return r.result?.result?.value; });

try {
  await waitPort();
  const send = await connect();
  console.log('手机竖屏测试 · 390×844 触屏模拟\n');

  const initial = await evalIn(send, `(() => {
    Render.resize();
    const hint = document.querySelector('.rotate-hint');
    const button = document.querySelector('#continue-portrait');
    return {
      coarse: window.matchMedia('(any-pointer: coarse)').matches,
      touchMode: Render.touchMode,
      portrait: Render.portrait,
      hintDisplay: hint ? getComputedStyle(hint).display : 'missing',
      buttonExists: !!button,
      buttonVisible: !!button && button.getBoundingClientRect().height > 0
    };
  })()`);
  check('手机被识别为触屏竖屏状态', initial.coarse && initial.touchMode && initial.portrait);
  check('首次竖屏时仍显示横屏建议', initial.hintDisplay !== 'none', `display=${initial.hintDisplay}`);
  check('横屏遮罩上提供可见的继续竖屏按钮', initial.buttonExists && initial.buttonVisible);

  const continued = await evalIn(send, `(() => {
    const button = document.querySelector('#continue-portrait');
    if (!button) return { clicked: false };
    button.click();
    Render.resize();
    const hint = document.querySelector('.rotate-hint');
    const canvas = document.querySelector('#game');
    return {
      clicked: true,
      allowPortrait: Render.allowPortrait,
      blocked: Render.blockedByPortrait(),
      hintDisplay: getComputedStyle(hint).display,
      canvasW: canvas.width,
      canvasH: canvas.height,
      touchMode: Render.touchMode
    };
  })()`);
  check('点击后可以解除竖屏阻断',
    continued.clicked && continued.allowPortrait && !continued.blocked && continued.hintDisplay === 'none',
    `allow=${continued.allowPortrait} blocked=${continued.blocked} display=${continued.hintDisplay}`);
  check('继续竖屏后画布和触屏模式仍可运行',
    continued.canvasW > 0 && continued.canvasH > 0 && continued.touchMode,
    `canvas=${continued.canvasW}×${continued.canvasH} touch=${continued.touchMode}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
} catch (e) {
  console.log('运行失败：' + e.message);
  fail++;
} finally {
  try { ws && ws.close(); } catch {}
  try { spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(fail === 0 ? 0 : 1);
}
