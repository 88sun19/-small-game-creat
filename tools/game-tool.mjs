#!/usr/bin/env node
// 把游戏能力包装成工具：只做三件事——读状态、跑完一次循环、读存档。
// 边界写在 tools/policy.json，本文件只负责执行边界，不自己另立规则。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ERR, makeOk, makeErr, validateState, checkFrames, checkScore } from './protocol.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const POLICY = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'policy.json'), 'utf8'));
const LOG = path.join(ROOT, 'logs', 'tool-calls.jsonl');
const CDP = process.env.CDP_URL || 'http://127.0.0.1:9222';

const argv = process.argv.slice(2);
const op = argv[0];
const opt = {};
for (let i = 1; i < argv.length; i += 2) opt[argv[i].replace(/^--/, '')] = argv[i + 1];

// ---- 边界判定：参数与路径先过 policy，过不了直接拒绝，不触达游戏 ----
function guard() {
  // 整条操作被拒（没有 param 的规则才是“一刀切拒绝”）
  const blanket = POLICY.deny.find(r => r.op === op && !r.param && !r.path);
  if (blanket) return makeErr(op, blanket.code, `${blanket.reason}（policy.deny.op=${blanket.op}）`);
  const allowed = POLICY.allow.some(r => r.op === op);
  if (!allowed) return makeErr(op, ERR.DENIED, `操作 ${op} 不在 policy.allow 内`);
  if (op === 'run') {
    const f = Number(opt.frames ?? 600);
    try { checkFrames(f); } catch (e) { return makeErr(op, e.code, e.message); }
    const cap = POLICY.deny.find(r => r.op === 'run' && r.param === 'frames');
    if (cap && f > cap.max) return makeErr(op, cap.code, `${cap.reason}（${f} > ${cap.max}）`);
  }
  if (op === 'read') {
    const p = String(opt.path || '');
    const hit = POLICY.deny.find(r => r.path && new RegExp(r.path).test(p));
    if (hit) return makeErr(op, hit.code, hit.reason);
    const abs = path.resolve(ROOT, p);
    if (!abs.startsWith(ROOT + path.sep)) return makeErr(op, ERR.DENIED, '路径落在项目目录以外');
  }
  return null;
}

function digest(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 10);
}

function log(rec) {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, JSON.stringify(rec) + '\n', 'utf8');
}

// ---- 与页面通信：极简 CDP，不引第三方依赖 ----
async function withPage(fn) {
  const list = await (await fetch(`${CDP}/json/list`)).json();
  const pages = list.filter(t => t.type === 'page');
  const target = pages.find(t => /index\.html$/.test(t.url)) || pages[0];
  if (!target) throw Object.assign(new Error('没有可用的页面'), { code: ERR.GAME_NOT_READY });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('CDP 连接失败')); });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise(res => {
    const id = ++seq; pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  try {
    const r = await send('Runtime.evaluate', { expression: fn, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw Object.assign(new Error(r.result.exceptionDetails.text || '页面执行异常'), { code: ERR.INTERNAL });
    return r.result?.result?.value;
  } finally { ws.close(); }
}

const READ_STATE = `(() => {
  if (typeof Game === 'undefined' || !Game.player) return null;
  return { state: Game.state, distance: Math.round(Game.distance), score: Game.score,
           hp: Game.player.hp, coins: Game.runCoins || 0, onGround: !!Game.player.onGround };
})()`;

const RUN_ONCE = frames => `(() => {
  const p = Game.player;
  Game.startRun();
  let ended = '';
  const origOver = Game.gameOver.bind(Game);
  Game.gameOver = r => { ended = r || 'over'; origOver(r); };
  for (let f = 0; f < ${frames}; f++) {
    if (Game.state !== 'playing') break;
    let near = null;
    for (const o of Game.obstacles) {
      if (o.dead) continue;
      const d = o.x - (p.x + p.w);
      if (d > -16 && d < 220 && (!near || d < near.d)) near = { o, d };
    }
    if (near) {
      if (near.o.type === 'bar') { if (p.onGround && !p.sliding && near.d < 190) Input.slideQueued = true; }
      else if (p.onGround && near.d < 150) Input.jumpQueued = true;
    } else if (p.onGround && World.groundAt(p.x + p.w + 60) === null) {
      Input.jumpQueued = true;
    }
    updatePlaying(1 / 60);
  }
  const state = Game.state === 'playing' ? 'playing' : Game.state;
  return { frames: ${frames}, ended: ended || (state === 'playing' ? '' : state),
           state: state === 'over' ? 'over' : state,
           distance: Math.round(Game.distance), score: Game.score,
           hp: p.hp, coins: Game.runCoins || 0, onGround: !!p.onGround };
})()`;

async function main() {
  const t0 = Date.now();
  const blocked = guard();
  if (blocked) return blocked;

  if (op === 'read') {
    const abs = path.resolve(ROOT, String(opt.path || ''));
    if (!fs.existsSync(abs)) return makeErr(op, ERR.NOT_FOUND, `没有这个文件：${opt.path}`);
    const text = fs.readFileSync(abs, 'utf8');
    return makeOk('read', { path: opt.path, bytes: Buffer.byteLength(text), lines: text.split('\n').length });
  }

  if (op === 'state' || op === 'save-read') {
    const raw = await withPage(op === 'state' ? READ_STATE : `(() => {
      try { return JSON.parse(localStorage.getItem('endless_runner_save_v1') || 'null'); } catch (e) { return null; }
    })()`);
    if (raw === null || raw === undefined) throw Object.assign(new Error('页面未就绪或读不到数据'), { code: ERR.GAME_NOT_READY });
    if (op === 'state') return makeOk('state', validateState(raw));
    return makeOk('save-read', { record: raw });
  }

  if (op === 'run') {
    const frames = Number(opt.frames ?? 600);
    const raw = await withPage(RUN_ONCE(frames));
    if (!raw) throw Object.assign(new Error('页面未就绪'), { code: ERR.GAME_NOT_READY });
    const { frames: _f, ended, ...snap } = raw;
    return makeOk('run', { frames: _f, ended, state: validateState(snap) });
  }

  return makeErr(op, ERR.INTERNAL, `未实现：${op}`);
}

main()
  .then(res => {
    log({ ts: res.ts, tool: 'game-tool', op, params: digest(opt), ok: res.ok, code: res.error ? res.error.code : 'OK' });
    console.log(JSON.stringify(res, null, 2));
  })
  .catch(e => {
    const res = makeErr(op, e.code && Object.values(ERR).includes(e.code) ? e.code : ERR.INTERNAL, e.message);
    log({ ts: res.ts, tool: 'game-tool', op, params: digest(opt), ok: false, code: res.error.code });
    console.log(JSON.stringify(res, null, 2));
    process.exitCode = 1;
  });
