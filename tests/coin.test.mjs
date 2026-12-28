#!/usr/bin/env node
// 金币弧线测试：空中金币必须由玩家真实单次跳跃的物理轨迹生成。
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 9800 + Math.floor(Math.random() * 150);
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/').replace(/ /g, '%20');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'coin-'));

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

try {
  await waitPort();
  const send = await connect();
  console.log('金币轨迹测试 · 无头 Edge 打开 index.html\n');

  const physics = await evalIn(send, `(() => {
    if (typeof Game.coinArcPoints !== 'function') return { available: false };
    const speed = CONFIG.world.baseSpeed, groundY = CONFIG.world.groundY;
    const points = Game.coinArcPoints(100, 5, groundY, speed);
    const upG = CONFIG.player.gravity;
    const v0 = -CONFIG.player.jumpVelocity;
    const upTime = v0 / upG;
    const apex = v0 * v0 / (2 * upG);
    const downG = upG * CONFIG.player.fallGravityMultiplier;
    const downTime = Math.sqrt(2 * apex / downG);
    const landY = groundY - CONFIG.player.height / 2;
    let maxError = 0;
    for (const p of points) {
      const t = (p.x - 100) / speed;
      const expected = t <= upTime
        ? landY - v0 * t + 0.5 * upG * t * t
        : landY - apex + 0.5 * downG * (t - upTime) * (t - upTime);
      maxError = Math.max(maxError, Math.abs(p.y - expected));
    }
    return { available: true, points, maxError, start: points[0], end: points[points.length - 1], landY };
  })()`);
  check('存在按游戏物理计算的金币弧线', physics.available === true);
  check('每枚空中金币都与真实跳跃轨迹重合', physics.available && physics.maxError < 0.01,
    physics.available ? `maxError=${physics.maxError.toFixed(4)}px` : '未实现');
  const y = physics.points?.map(p => p.y) || [];
  check('金币曲线先上升再下降且两端高于地面',
    physics.available && y[0] < physics.landY && y[2] < y[0] && y[2] < y[4] && y[4] < physics.landY,
    y.length ? y.map(v => Math.round(v)).join(' → ') : '无数据');

  const spread = await evalIn(send, `(() => {
    if (typeof Game.coinArcPoints !== 'function') return { available: false };
    const slow = Game.coinArcPoints(0, 5, CONFIG.world.groundY, CONFIG.world.baseSpeed);
    const fast = Game.coinArcPoints(0, 5, CONFIG.world.groundY, CONFIG.world.maxSpeed);
    return {
      available: true,
      slowSpan: slow[4].x - slow[0].x,
      fastSpan: fast[4].x - fast[0].x
    };
  })()`);
  check('速度越高，跳跃金币弧在水平方向自然拉长',
    spread.available && spread.fastSpan > spread.slowSpan,
    spread.available ? `${Math.round(spread.slowSpan)}px → ${Math.round(spread.fastSpan)}px` : '未实现');

  const wiring = await evalIn(send, `(() => {
    if (typeof Game.coinArcPoints !== 'function') return { available: false };
    Game.startRun();
    Game.obstacles.length = 0; Game.coins.length = 0; Game.powerups.length = 0;
    Game.nextCoinX = 420;
    CONFIG.coin.clusterMin = 3; CONFIG.coin.clusterMax = 3; CONFIG.coin.arcChance = 1;
    const original = Game.coinArcPoints;
    let calls = 0;
    Game.coinArcPoints = () => {
      calls++;
      return [{ x: 420, y: 350 }, { x: 460, y: 300 }, { x: 500, y: 350 }];
    };
    try {
      Entities.populate(0, 700, CONFIG.world.groundY, false, false);
      const placed = Game.coins.filter(c => c.x >= 420 && c.x <= 500).map(c => [c.x, c.y]);
      return { available: true, calls, placed };
    } finally {
      Game.coinArcPoints = original;
    }
  })()`);
  check('地图生成器实际使用新的金币弧线', wiring.available && wiring.calls > 0 && wiring.placed.length === 3,
    wiring.available ? `calls=${wiring.calls} placed=${wiring.placed.length}` : '未实现');

  const straight = await evalIn(send, `(() => {
    Game.startRun();
    Game.obstacles.length = 0; Game.coins.length = 0; Game.powerups.length = 0;
    Game.nextCoinX = 420;
    CONFIG.coin.clusterMin = 3; CONFIG.coin.clusterMax = 3; CONFIG.coin.arcChance = 0;
    Entities.populate(0, 700, CONFIG.world.groundY, false, false);
    const ys = Game.coins.filter(c => c.x >= 420 && c.x < 600).map(c => c.y);
    return {
      ys,
      expectedY: CONFIG.world.groundY - CONFIG.player.height / 2
    };
  })()`);
  check('水平金币与角色正常站立时的身体中心同高',
    straight.ys.length === 3 && straight.ys.every(y => y === straight.expectedY),
    `coins=${straight.ys.map(v => v.toFixed(1)).join(',')} expected=${straight.expectedY}`);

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
