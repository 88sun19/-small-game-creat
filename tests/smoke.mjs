#!/usr/bin/env node
// 冒烟测试：主路径 2 条 + 失败路径 2 条。
// 真机无法手动点，这里用无头 Edge 打开 index.html，在页面里执行同样的调用。
// 运行：node tests/smoke.mjs
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 9400 + Math.floor(Math.random() * 400);   // 随机端口：上一次运行的残留实例不会顶掉本次
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/').replace(/ /g, '%20');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-'));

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
  console.log('冒烟测试 · 无头 Edge 打开 index.html\n');

  console.log('[S1] 主路径：开局');
  const s1 = await evalIn(send, `(() => { Game.startRun(); return { state: Game.state, hp: Game.player.hp, segs: Game.segments.length, ahead: Game.worldEndX - Game.player.x }; })()`);
  check('开局进入 playing', s1.state === 'playing', `state=${s1.state}`);
  check('血量回满 3', s1.hp === 3, `hp=${s1.hp}`);
  check('地形已铺到角色前方', s1.segs >= 1 && s1.ahead > 200, `segs=${s1.segs} ahead=${Math.round(s1.ahead)}px`);

  console.log('\n[S2] 主路径：跑完一次循环并结算');
  const s2 = await evalIn(send, `(() => {
    Game.startRun();
    let frames = 0;
    for (; frames < 600 && Game.state === 'playing'; frames++) updatePlaying(1/60);
    Game.gameOver('smoke');
    const rec = JSON.parse(localStorage.getItem('endless_runner_save_v1') || 'null');
    return { frames, distance: Math.round(Game.distance), ended: Game.state, rec };
  })()`);
  check('循环推进无异常', s2.frames > 0, `frames=${s2.frames} distance=${s2.distance}m`);
  check('结算进入 over', s2.ended === 'over', `state=${s2.ended}`);
  check('存档已写入且字段齐全', !!s2.rec && typeof s2.rec.best === 'number' && typeof s2.rec.bestDistance === 'number');

  console.log('\n[F1] 失败路径：存档被写坏');
  const f1 = await evalIn(send, `(() => {
    localStorage.setItem('endless_runner_save_v1', '{"best": 120, "coins": ');
    Save.load();
    return { best: Save.data.best, broken: localStorage.getItem('endless_runner_save_v1.broken') !== null };
  })()`);
  check('坏档不抛异常并回落到默认值', f1.best === 0, `best=${f1.best}`);
  check('原文留了 .broken 备份', f1.broken === true);

  console.log('\n[F2] 失败路径：存储不可用');
  const f2 = await evalIn(send, `(() => {
    const orig = localStorage.setItem.bind(localStorage);
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    let threw = false;
    try { Save.save(); } catch (e) { threw = true; }
    localStorage.setItem = orig;
    return { threw };
  })()`);
  check('存储写失败时 save() 不抛异常', f2.threw === false);

  console.log('\n[F3] 失败路径：存档被篡改成超大分数');
  const f3 = await evalIn(send, `(() => {
    localStorage.setItem('endless_runner_save_v1', JSON.stringify({ version: 2, best: 1e9, bestDistance: 12, coins: 3, unlocked: ['classic'], skin: 'classic', played: true }));
    Save.load();
    return { best: Save.data.best, coins: Save.data.coins };
  })()`);
  check('超上限的最高分被拒绝并回落', f3.best === 0, `best=${f3.best} coins=${f3.coins}`);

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
