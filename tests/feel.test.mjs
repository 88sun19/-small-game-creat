#!/usr/bin/env node
// 手感测试：跳跃规则（实验 6 改动 1）。
// 只验证三条判定，不看画面：空中不许补一段跳、土狼时间有效、落地缓冲生效、二段跳不受影响。
// 运行：node tests/feel.test.mjs
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 9400 + Math.floor(Math.random() * 400);   // 随机端口：上一次运行的残留实例不会顶掉本次
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/').replace(/ /g, '%20');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'feel-'));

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
  const tab = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(PAGE_URL)}`, { method: 'PUT' })).json();
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable');
  for (let i = 0; i < 40; i++) {
    const r = await send('Runtime.evaluate', { expression: 'typeof Game !== "undefined" && !!Game.player', returnByValue: true });
    if (r.result?.result?.value === true) return send;
    await sleep(250);
  }
  throw new Error('页面脚本未就绪');
}

const evalIn = (send, expr) => send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  .then(r => { if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text); return r.result?.result?.value; });

// 页面里的公共准备：站在地面、跳跃计数清零、输入队列清空
const SETUP = `
const __p = Game.player;
Game.startRun();
__p.x = 400; __p.y = CONFIG.world.groundY - __p.h; __p.vy = 0;
__p.onGround = true; __p.jumps = 0; __p.sliding = false;
__p.coyote = CONFIG.player.coyoteTime; __p.jumpBuffer = 0;
Input.jumpQueued = false;
`;

try {
  await waitPort();
  const send = await connect();
  console.log('手感测试 · 无头 Edge 打开 index.html\n');

  console.log('[J1] 规则：空中不许补「一段跳」');
  const j1 = await evalIn(send, `(() => {
    ${SETUP}
    // 已经跑出平台、且宽限时间归零：此时按跳不应起跳
    __p.onGround = false; __p.coyote = 0; __p.jumps = 0; __p.y -= 40;
    Input.jumpQueued = true;
    updatePlaying(1 / 120);
    updatePlaying(1 / 120);
    return { vy: Math.round(__p.vy), jumps: __p.jumps };
  })()`);
  check('滞空且无宽限时按跳不起跳', j1.jumps === 0 && j1.vy > -100, `vy=${j1.vy} jumps=${j1.jumps}`);

  console.log('\n[J2] 土狼时间：刚离地 0.09s 内仍可一段跳');
  const j2 = await evalIn(send, `(() => {
    ${SETUP}
    __p.onGround = false; __p.coyote = CONFIG.player.coyoteTime; __p.jumps = 0; __p.y -= 30;
    Input.jumpQueued = true;
    updatePlaying(1 / 120);
    return { vy: Math.round(__p.vy), jumps: __p.jumps };
  })()`);
  check('宽限内按跳成功起跳', j2.jumps === 1 && j2.vy < -700, `vy=${j2.vy} jumps=${j2.jumps}`);

  console.log('\n[J3] 二段跳不受影响');
  const j3 = await evalIn(send, `(() => {
    ${SETUP}
    __p.onGround = false; __p.coyote = 0; __p.jumps = 1; __p.y -= 60;
    Input.jumpQueued = true;
    updatePlaying(1 / 120);
    return { vy: Math.round(__p.vy), jumps: __p.jumps };
  })()`);
  check('已用一段跳后可以二段跳', j3.jumps === 2 && j3.vy < -600, `vy=${j3.vy} jumps=${j3.jumps}`);

  console.log('\n[J4] 落地缓冲：落地前 0.1s 按下，落地当帧起跳');
  const j4 = await evalIn(send, `(() => {
    ${SETUP}
    // 两次跳都用在半空、正在下落，离地面 8px
    __p.onGround = false; __p.coyote = 0; __p.jumps = 2;
    __p.y = CONFIG.world.groundY - __p.h - 8; __p.vy = 300;
    Input.jumpQueued = true;
    let frames = 0, jumpFrame = -1;
    for (; frames < 60; frames++) {
      updatePlaying(1 / 120);
      if (__p.vy < -500 && __p.jumps === 1) { jumpFrame = frames; break; }
    }
    return { frames, jumpFrame, onGround: __p.onGround, vy: Math.round(__p.vy), jumps: __p.jumps };
  })()`);
  check('落地后由缓冲自动起跳', j4.jumpFrame >= 0 && j4.jumps === 1, `起跳于第 ${j4.jumpFrame} 帧 vy=${j4.vy}`);

  console.log('\n[J5] 缓冲过期不作数');
  const j5 = await evalIn(send, `(() => {
    ${SETUP}
    __p.onGround = false; __p.coyote = 0; __p.jumps = 2;
    __p.y = CONFIG.world.groundY - __p.h - 8; __p.vy = 300;
    Input.jumpQueued = true;
    // 先推进 20 帧（约 0.167s > 缓冲 0.1s），再让角色落地
    for (let i = 0; i < 20; i++) updatePlaying(1 / 120);
    let jumped = false;
    for (let i = 0; i < 60; i++) { updatePlaying(1 / 120); if (__p.jumps === 1 && __p.vy < -500) { jumped = true; break; } }
    return { jumped, jumps: __p.jumps };
  })()`);
  check('缓冲超时后落地不再自动起跳', j5.jumped === false, `jumps=${j5.jumps}`);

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
