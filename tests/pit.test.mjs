#!/usr/bin/env node
// 掉坑测试：没有跳起时落入坑中应立即失败；正常跳跃跨坑不能被误判。
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 9800 + Math.floor(Math.random() * 150);
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/').replace(/ /g, '%20');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pit-'));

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

const SCENE = `
Game.startRun();
Game.segments.length = 0;
Game.segments.push({ x0: -400, x1: 400, y: 430 }, { x0: 720, x1: 1600, y: 430 });
Game.worldEndX = 1200;
World.lastY = 430;
World.afterPit = true;
Game.obstacles.length = 0;
Game.coins.length = 0;
Game.powerups.length = 0;
const __p = Game.player;
__p.x = 360; __p.y = 430 - __p.h; __p.vy = 0;
__p.onGround = true; __p.jumps = 0; __p.sliding = false;
__p.coyote = CONFIG.player.coyoteTime; __p.jumpBuffer = 0;
Input.jumpQueued = false; Input.slideQueued = false;
`;

try {
  await waitPort();
  const send = await connect();
  console.log('掉坑测试 · 无头 Edge 打开 index.html\n');

  const fall = await evalIn(send, `(() => {
    ${SCENE}
    let frames = 0;
    for (; frames < 90 && Game.state === 'playing'; frames++) updatePlaying(1 / 120);
    return {
      frames, state: Game.state, reason: Game.deathReason,
      x: Math.round(__p.x), feet: Math.round(__p.y + __p.h),
      center: Math.round(__p.x + __p.w / 2), platform: 430
    };
  })()`);
  check('不跳起而跑进最宽坑会在到达右平台前失败', fall.state === 'over' && fall.reason === 'fall',
    `state=${fall.state} reason=${fall.reason} x=${fall.x} feet=${fall.feet}`);
  check('失败发生在角色跑到右侧平台之前', fall.state === 'over' && fall.center < 720,
    `center=${fall.center}`);

  const jump = await evalIn(send, `(() => {
    ${SCENE}
    Input.jumpQueued = true;
    let doubled = false;
    let frames = 0;
    for (; frames < 240 && Game.state === 'playing'; frames++) {
      if (!doubled && __p.jumps === 1 && __p.vy > 150) {
        Input.jumpQueued = true;
        doubled = true;
      }
      updatePlaying(1 / 120);
    }
    return {
      frames, state: Game.state, reason: Game.deathReason,
      x: Math.round(__p.x), onGround: __p.onGround, feet: Math.round(__p.y + __p.h), doubled
    };
  })()`);
  check('二段跳能跨过配置允许的最宽坑', jump.state === 'playing' && jump.x > 700 && jump.doubled,
    `x=${jump.x} doubled=${jump.doubled} state=${jump.state}`);
  check('跨坑后重新落稳在右侧平台', jump.state === 'playing' && jump.onGround && jump.feet === 430,
    `x=${jump.x} onGround=${jump.onGround} feet=${jump.feet}`);

  const airRescue = await evalIn(send, `(() => {
    ${SCENE}
    let frames = 0;
    for (; frames < 40; frames++) updatePlaying(1 / 120);
    const aliveAfterCoyote = Game.state === 'playing' && __p.jumps === 0;
    Input.jumpQueued = true;
    let doubled = false;
    for (; frames < 260 && Game.state === 'playing'; frames++) {
      if (!doubled && __p.jumps === 1 && __p.vy > 150) {
        Input.jumpQueued = true;
        doubled = true;
      }
      updatePlaying(1 / 120);
    }
    return {
      aliveAfterCoyote, doubled, state: Game.state,
      x: Math.round(__p.x), onGround: __p.onGround, feet: Math.round(__p.y + __p.h)
    };
  })()`);
  check('跑出平台超过土狼时间后仍保留空中起跳救回机会',
    airRescue.aliveAfterCoyote && airRescue.doubled && airRescue.state === 'playing' &&
      airRescue.x > 700 && airRescue.onGround && airRescue.feet === 430,
    `alive=${airRescue.aliveAfterCoyote} doubled=${airRescue.doubled} state=${airRescue.state} x=${airRescue.x}`);

  const rescue = await evalIn(send, `(() => {
    ${SCENE}
    __p.x = 550; __p.y = 430 - __p.h + 20; __p.vy = 300;
    __p.onGround = false; __p.jumps = 1; __p.coyote = 0;
    Input.jumpQueued = true;
    let frames = 0;
    for (; frames < 180 && Game.state === 'playing'; frames++) updatePlaying(1 / 120);
    return {
      frames, state: Game.state, reason: Game.deathReason,
      x: Math.round(__p.x), onGround: __p.onGround, feet: Math.round(__p.y + __p.h)
    };
  })()`);
  check('已低于台面但保留二段跳时仍能按跳救回平台',
    rescue.state === 'playing' && rescue.x > 700 && rescue.onGround && rescue.feet === 430,
    `state=${rescue.state} x=${rescue.x} onGround=${rescue.onGround} feet=${rescue.feet}`);

  const exhausted = await evalIn(send, `(() => {
    ${SCENE}
    __p.x = 500; __p.y = 430 - __p.h + 20; __p.vy = 300;
    __p.onGround = false; __p.jumps = 2; __p.coyote = 0;
    let frames = 0;
    for (; frames < 120 && Game.state === 'playing'; frames++) updatePlaying(1 / 120);
    return {
      frames, state: Game.state, reason: Game.deathReason,
      x: Math.round(__p.x), bottom: Math.round(__p.y + __p.h)
    };
  })()`);
  check('两次跳跃都用完且轨迹无法落回平台时立即失败',
    exhausted.state === 'over' && exhausted.reason === 'fall' && exhausted.bottom < 600,
    `state=${exhausted.state} reason=${exhausted.reason} bottom=${exhausted.bottom}`);

  const widths = await evalIn(send, `({
    min: CONFIG.world.pitMinWidth,
    baseMax: CONFIG.world.pitMaxWidth,
    limit: CONFIG.world.pitMaxLimit
  })`);
  check('坑洞宽度已加宽且保留变化范围',
    widths.min >= 180 && widths.baseMax > widths.min && widths.limit > widths.baseMax && widths.limit <= 320,
    `${widths.min}~${widths.baseMax}px，后期上限 ${widths.limit}px`);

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
