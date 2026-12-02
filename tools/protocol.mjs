// 工具对外协议：返回值与状态结构的唯一实现。
// 依据 docs/CONTRACT.md 编写；本文件不引用游戏代码，测试也不引用游戏代码。

export const ERR = Object.freeze({
  BAD_PARAMS: 'BAD_PARAMS',
  DENIED: 'DENIED',
  NOT_FOUND: 'NOT_FOUND',
  GAME_NOT_READY: 'GAME_NOT_READY',
  INTERNAL: 'INTERNAL',
});

// 状态字段 → 期望类型（见 CONTRACT.md 第 2 节）
const STATE_FIELDS = {
  state: 'string',
  distance: 'number',
  score: 'number',
  hp: 'number',
  coins: 'number',
  onGround: 'boolean',
};
const STATE_ENUM = ['menu', 'playing', 'paused', 'over'];
const MAX_SCORE = 999999;

export function makeOk(tool, data) {
  return { ok: true, tool, ts: new Date().toISOString(), data, error: null };
}

export function makeErr(tool, code, message) {
  if (!Object.values(ERR).includes(code)) {
    throw new Error(`未登记的错误码：${code}`);
  }
  return { ok: false, tool, ts: new Date().toISOString(), data: null, error: { code, message: String(message ?? '') } };
}

// 校验并归一化游戏状态；不合法直接抛 BAD_PARAMS，交给调用方转成 ToolResult
export function validateState(raw) {
  if (!raw || typeof raw !== 'object') throw bad('状态不是对象');
  const keys = Object.keys(raw);
  for (const k of keys) {
    if (!(k in STATE_FIELDS)) throw bad(`多出未约定字段：${k}`);
  }
  for (const [k, type] of Object.entries(STATE_FIELDS)) {
    if (!(k in raw)) throw bad(`缺少字段：${k}`);
    if (typeof raw[k] !== type) throw bad(`字段 ${k} 类型应为 ${type}，实际 ${typeof raw[k]}`);
  }
  if (!STATE_ENUM.includes(raw.state)) throw bad(`state 取值越界：${raw.state}`);
  checkScore(raw.score);
  for (const k of ['distance', 'coins']) {
    if (!Number.isFinite(raw[k]) || raw[k] < 0) throw bad(`${k} 必须是非负数字`);
  }
  if (!Number.isInteger(raw.hp) || raw.hp < 0 || raw.hp > 3) throw bad(`hp 必须是 0~3 的整数，实际 ${raw.hp}`);
  return {
    state: raw.state,
    distance: raw.distance,
    score: raw.score,
    hp: raw.hp,
    coins: raw.coins,
    onGround: raw.onGround,
  };
}

export function checkScore(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw bad('score 必须是数字');
  if (!Number.isInteger(n)) throw bad(`score 必须是整数，实际 ${n}`);
  if (n < 0 || n > MAX_SCORE) throw bad(`score 越界：${n}，约定 0~${MAX_SCORE}`);
  return n;
}

export function checkFrames(n) {
  if (!Number.isInteger(n)) throw bad(`frames 必须是整数，实际 ${n}`);
  if (n < 1 || n > 3600) throw bad(`frames 越界：${n}，约定 1~3600`);
  return n;
}

// 存档校验：返回问题清单，空数组表示合规（见 CONTRACT.md 第 4 节）
export function validateSaveRecord(r) {
  const errs = [];
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['存档不是对象'];
  const expect = {
    version: 'number', best: 'number', bestDistance: 'number', coins: 'number',
    unlocked: 'object', skin: 'string', played: 'boolean',
  };
  for (const [k, t] of Object.entries(expect)) {
    if (!(k in r)) { errs.push(`缺少字段：${k}`); continue; }
    if (typeof r[k] !== t) errs.push(`字段 ${k} 类型应为 ${t}，实际 ${typeof r[k]}`);
  }
  for (const k of Object.keys(r)) if (!(k in expect)) errs.push(`多出未约定字段：${k}`);
  if (r.version !== 2) errs.push(`version 应为 2，实际 ${r.version}`);
  for (const k of ['best', 'bestDistance', 'coins']) {
    if (typeof r[k] === 'number' && (!Number.isInteger(r[k]) || r[k] < 0)) errs.push(`${k} 必须是非负整数`);
  }
  if (!Array.isArray(r.unlocked) || !r.unlocked.every(x => typeof x === 'string')) errs.push('unlocked 必须是字符串数组');
  else if (!r.unlocked.includes('classic')) errs.push('unlocked 必须含 classic');
  if (typeof r.skin === 'string' && Array.isArray(r.unlocked) && !r.unlocked.includes(r.skin)) errs.push(`skin ${r.skin} 不在 unlocked 内`);
  return errs;
}

function bad(msg) {
  const e = new Error(msg);
  e.code = ERR.BAD_PARAMS;
  return e;
}
