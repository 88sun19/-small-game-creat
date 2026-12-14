#!/usr/bin/env node
// 动效测试：系统「减少动效」偏好（实验 6 改动 2）。
// 用 CDP 模拟 prefers-reduced-motion 后再加载页面，验证震动/闪白被关掉、粒子上限被压低，
// 并且玩家的显式开关优先于系统偏好。
// 运行：node tests/motion.test.mjs
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 9400 + Math.floor(Math.random() * 400);   // 随机端口：上一次运行的残留实例不会顶掉本次
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/').replace(/ /g, '%20');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-'));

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
const rawSend = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });

// openPage(reduceMotion) → 先设媒体模拟再导航，保证页面启动时读到的就是目标偏好
async function openPage(reduceMotion) {
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = rawSend;
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: reduceMotion ? 'reduce' : 'no-preference' }],
  });
  await send('Page.navigate', { url: PAGE_URL });
  for (let i = 0; i < 40; i++) {
    const r = await send('Runtime.evaluate', { expression: 'typeof Game !== "undefined" && !!Game.player', returnByValue: true });
    if (r.result?.result?.value === true) return send;
    await sleep(250);
  }
  throw new Error('页面脚本未就绪');
}

const evalIn = (send, expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  .then(r => { if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text); return r.result?.result?.value; });

try {
  await waitPort();
  console.log('动效测试 · 无头 Edge 模拟 prefers-reduced-motion\n');

  console.log('[M1] 系统要求减少动效时');
  let send = await openPage(true);
  const m1 = await evalIn(send, `(() => {
    if (typeof MotionPref === 'undefined') return { missing: true, shakeEnabled: CONFIG.effect.shakeEnabled, maxParticles: CONFIG.effect.maxParticles };
    const reduced = MotionPref.reduced;
    Game.startRun();
    Game.gameOver('fall');            // 掉坑会触发震动
    const shakeAfterOver = Game.shake;
    updatePlaying(1 / 120);           // 推进一帧，衰减逻辑执行
    return {
      reduced,
      shakeEnabled: CONFIG.effect.shakeEnabled,
      maxParticles: CONFIG.effect.maxParticles,
      shakeAfterOver,
      shakeAfterFrame: Game.shake,
    };
  })()`);
  check('偏好被识别为「减少动效」', m1.reduced === true);
  check('屏幕震动开关关闭', m1.shakeEnabled === false, `shakeEnabled=${m1.shakeEnabled}`);
  check('粒子上限压到 80', m1.maxParticles === 80, `maxParticles=${m1.maxParticles}`);
  check('结算后震动被清零', m1.shakeAfterFrame === 0, `over=${m1.shakeAfterOver} → frame=${m1.shakeAfterFrame}`);

  console.log('\n[M2] 玩家显式开启动效，优先于系统偏好');
  const m2 = await evalIn(send, `(() => {
    const r = MotionPref.toggle();     // 关掉减少动效 → 恢复震动
    const saved = JSON.parse(localStorage.getItem('endless_runner_motion_v1') || 'null');
    return { reduced: r, shakeEnabled: CONFIG.effect.shakeEnabled, maxParticles: CONFIG.effect.maxParticles, saved };
  })()`);
  check('开关切回后震动恢复', m2.reduced === false && m2.shakeEnabled === true);
  check('粒子上限恢复 260', m2.maxParticles === 260, `maxParticles=${m2.maxParticles}`);
  check('选择写入独立的偏好键', !!m2.saved && m2.saved.reduced === false, JSON.stringify(m2.saved));

  console.log('\n[M3] 新会话：玩家选择覆盖系统偏好');
  const m3 = await evalIn(send, `(() => {
    MotionPref.reduced = false;
    MotionPref.detect();               // 模拟重开页面后的读取顺序
    return { reduced: MotionPref.reduced, shakeEnabled: CONFIG.effect.shakeEnabled };
  })()`);
  check('存过选择后不再跟随系统偏好', m3.reduced === false && m3.shakeEnabled === true);

  console.log('\n[M4] 无偏好时默认保留动效');
  send = await openPage(false);
  const m4 = await evalIn(send, `(() => ({ reduced: MotionPref.reduced, shakeEnabled: CONFIG.effect.shakeEnabled, maxParticles: CONFIG.effect.maxParticles }))()`);
  check('默认开启震动与完整粒子', m4.reduced === false && m4.shakeEnabled === true && m4.maxParticles === 260);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
} catch (e) {
  console.log('运行失败：' + e.message);
  fail++;
} finally {
  try { ws && ws.close(); } catch {}
  // 只 kill 启动器在 Windows 上会留下子进程，端口被占会让下一次运行连到旧实例
  try { spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(fail === 0 ? 0 : 1);
}
