#!/usr/bin/env node
// 节奏测试：速度随里程渐进提升，障碍间距随速度和进度收紧。
// 参考 Chrome 小恐龙：持续加速；间距由障碍宽度与当前速度共同决定，最大为最小两倍。
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 9400 + Math.floor(Math.random() * 400);
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/').replace(/ /g, '%20');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pacing-'));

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
  console.log('节奏测试 · 无头 Edge 打开 index.html\n');

  console.log('[P1] 速度随跑程持续提升');
  const p1 = await evalIn(send, `(() => {
    const base = CONFIG.world.baseSpeed, max = CONFIG.world.maxSpeed;
    const ramp = CONFIG.difficulty.speedRampMeters;
    return {
      base, max, ramp,
      start: Game.speedAtDistance(0),
      quarter: Game.speedAtDistance(ramp * 0.25),
      half: Game.speedAtDistance(ramp * 0.5),
      full: Game.speedAtDistance(ramp),
      beyond: Game.speedAtDistance(ramp * 2),
      quarterProgress: Game.speedProgress(ramp * 0.25)
    };
  })()`);
  check('开局使用基础速度', p1.start === p1.base, `${p1.start}px/s`);
  check('四分之一进度已达到约一半速度', Math.abs(p1.quarterProgress - 0.5) < 0.0001, `progress=${p1.quarterProgress}`);
  check('速度随里程单调提升', p1.start < p1.quarter && p1.quarter < p1.half && p1.half < p1.full,
    `${Math.round(p1.quarter)} → ${Math.round(p1.half)} → ${Math.round(p1.full)}`);
  check('达到上限后不再增长', p1.full === p1.max && p1.beyond === p1.max, `${p1.max}px/s`);

  console.log('\n[P2] 障碍间距由宽度、速度和进度共同决定');
  const p2 = await evalIn(send, `(() => {
    const width = CONFIG.obstacle.box.width;
    const startSpeed = CONFIG.world.baseSpeed, maxSpeed = CONFIG.world.maxSpeed;
    return {
      width, startSpeed, maxSpeed,
      multiplier: CONFIG.obstacle.gapRandomMultiplier,
      start: Game.obstacleGapRange(width, startSpeed, 0),
      late: Game.obstacleGapRange(width, maxSpeed, 1)
    };
  })()`);
  check('最大间距为最小间距的配置倍率', p2.start.max === Math.round(p2.start.min * p2.multiplier),
    `${p2.start.min}~${p2.start.max}px`);
  check('高速时世界间距变大以容纳速度', p2.late.min > p2.start.min && p2.late.max > p2.start.max,
    `${p2.start.min} → ${p2.late.min}px`);
  const startTime = (p2.start.min - p2.width) / p2.startSpeed;
  const lateTime = (p2.late.min - p2.width) / p2.maxSpeed;
  check('高速时最小净反应时间收紧', lateTime < startTime, `${startTime.toFixed(2)}s → ${lateTime.toFixed(2)}s`);

  console.log('\n[P3] 地图生成器实际使用新的间距计算');
  const p3 = await evalIn(send, `(() => {
    const originalRandom = Math.random;
    const originalRange = Game.obstacleGapRange;
    try {
      Math.random = () => 0;
      Game.startRun();
      Game.obstacles.length = 0;
      Game.coins.length = 0;
      Game.powerups.length = 0;
      Game.nextObstacleX = 0;
      let calls = 0;
      Game.obstacleGapRange = () => { calls++; return { min: 90, max: 90 }; };
      Entities.populate(0, 600, CONFIG.world.groundY, false, false);
      const xs = Game.obstacles.map(o => o.x);
      const gaps = xs.slice(1).map((x, i) => x - xs[i]);
      return { calls, count: xs.length, gaps };
    } finally {
      Math.random = originalRandom;
      Game.obstacleGapRange = originalRange;
    }
  })()`);
  check('障碍位置严格采用计算出的间距', p3.count === 4 && p3.calls === p3.count && p3.gaps.every(g => g === 90),
    `count=${p3.count} calls=${p3.calls} gaps=${p3.gaps.join(',')}`);

  console.log('\n[P4] 障碍种类、通行方式与绘制');
  const p4 = await evalIn(send, `(() => {
    const ob = CONFIG.obstacle, groundY = CONFIG.world.groundY;
    const types = Object.keys(ob.types);
    const defsOk = types.every(t => ob[t] && ob[t].width > 0 && ob[t].height > 0);
    const classifiedTypes = ob.jumpTypes.concat(ob.slideTypes);
    const classified = ob.jumpTypes.every(t => !ob.slideTypes.includes(t)) &&
      ob.slideTypes.every(t => !ob.jumpTypes.includes(t)) &&
      types.every(t => classifiedTypes.includes(t));
    const obstacle = t => Entities.obstacleAt(t, 0, groundY);
    const jumpOk = ob.jumpTypes.every(t => {
      const o = obstacle(t);
      return o.y + o.h === groundY && o.h < 90;
    });
    const slideOk = ob.slideTypes.every(t => {
      const o = obstacle(t), gap = groundY - (o.y + o.h);
      return gap === ob[t].bottomGap &&
        CONFIG.player.slideHeight < gap && CONFIG.player.height > gap;
    });
    const originalRandom = Math.random;
    const picked = [];
    try {
      let acc = 0, total = types.reduce((n, t) => n + ob.types[t], 0);
      for (const t of types) {
        const center = (acc + ob.types[t] / 2) / total;
        Math.random = () => center;
        picked.push(weightedPick(ob.types));
        acc += ob.types[t];
      }
    } finally { Math.random = originalRandom; }
    const pickerOk = new Set(picked).size === types.length;
    let drawOk = true, drawError = '';
    try {
      Game.startRun();
      Game.obstacles = types.map((t, i) => Entities.obstacleAt(t, 160 + i * 110, groundY));
      Game.coins.length = 0; Game.powerups.length = 0;
      Entities.draw();
    } catch (e) { drawOk = false; drawError = e.message; }
    return { count: types.length, defsOk, classified, jumpOk, slideOk, pickerOk, drawOk, drawError };
  })()`);
  check('六种障碍都有完整尺寸与出现权重', p4.count === 6 && p4.defsOk, `${p4.count} 种`);
  check('每种障碍只属于跳跃型或滑铲型', p4.classified, '分类互斥且覆盖全部障碍');
  check('跳跃障碍全部落地且高度可跳过', p4.jumpOk);
  check('滑铲障碍净空站在会撞、滑铲可通过', p4.slideOk);
  check('随机权重能够抽到每一种障碍', p4.pickerOk);
  check('新增障碍全部可绘制且不报错', p4.drawOk, p4.drawError);

  console.log('\n[P5] 只读版本查询接口');
  const p5 = await evalIn(send, `({
    type: typeof window.getAppVersion,
    returned: window.getAppVersion(),
    constant: APP_VERSION
  })`);
  check('页面接口返回当前版本号', p5.type === 'function' && p5.returned === 'v0.2.10', p5.returned);
  check('接口返回值与代码版本常量一致', p5.returned === p5.constant && /^v\d+\.\d+\.\d+$/.test(p5.constant), p5.constant);

  console.log('\n[P6] 后期最短平台仍能生成障碍');
  const p6 = await evalIn(send, `(() => {
    Game.startRun();
    Game.obstacles.length = 0;
    Game.coins.length = 0;
    Game.powerups.length = 0;
    Game.nextObstacleX = 0;
    Entities.populate(0, CONFIG.world.platformMinLen, CONFIG.world.groundY, true, true);
    return {
      platformMinLen: CONFIG.world.platformMinLen,
      count: Game.obstacles.length,
      types: Game.obstacles.map(o => o.type)
    };
  })()`);
  check('前后都是坑时最短平台仍至少有一个障碍', p6.count >= 1,
    `minLen=${p6.platformMinLen} types=${p6.types.join(',') || '无'}`);

  console.log('\n[P7] 六种障碍在连续类型轮次中都能出现');
  const p7 = await evalIn(send, `(() => {
    if (typeof Game.nextObstacleType !== 'function') return { available: false };
    const ob = CONFIG.obstacle;
    const bagSize = Object.values(ob.types).reduce((a, b) => a + b, 0);
    Game.startRun();
    const cycles = [];
    for (let c = 0; c < 2; c++) {
      const picked = [];
      for (let i = 0; i < bagSize; i++) picked.push(Game.nextObstacleType());
      cycles.push([...new Set(picked)].sort());
    }
    return { available: true, bagSize, cycles, expected: Object.keys(ob.types).sort() };
  })()`);
  check('存在受控的类型轮次机制', p7.available === true);
  check('每个完整轮次都包含六种障碍',
    p7.cycles?.length === 2 && p7.cycles.every(c => JSON.stringify(c) === JSON.stringify(p7.expected)),
    `cycles=${JSON.stringify(p7.cycles)}`);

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
