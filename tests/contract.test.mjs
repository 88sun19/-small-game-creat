#!/usr/bin/env node
// 契约测试：只依据 docs/CONTRACT.md 的字段与取值，不依据游戏代码。
// 运行：node tests/contract.test.mjs
import { makeOk, makeErr, validateState, checkScore, checkFrames, validateSaveRecord, ERR } from '../tools/protocol.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS  ${name}${extra ? '  — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${extra ? '  — ' + extra : ''}`); }
};
const throwsCode = (fn, code) => {
  try { fn(); return false; } catch (e) { return e.code === code; }
};

console.log('契约测试 · 依据 docs/CONTRACT.md');

// --- C1 ToolResult 六个字段，成功时 data 非空、error 为 null ---
console.log('\n[C1] ToolResult 结构');
const good = makeOk('state', { a: 1 });
ok('成功结果含 6 个约定字段', ['ok', 'tool', 'ts', 'data', 'error'].every(k => k in good));
ok('成功结果 ok=true 且 error=null', good.ok === true && good.error === null);
ok('成功结果 ts 可解析', !Number.isNaN(Date.parse(good.ts)));
const badRes = makeErr('state', ERR.DENIED, '越权');
ok('失败结果 data=null 且带 code/message', badRes.data === null && badRes.error.code === 'DENIED' && typeof badRes.error.message === 'string');
let unreg = false;
try { makeErr('state', 'WHATEVER', 'x'); } catch { unreg = true; }
ok('未登记错误码被拒绝', unreg);

// --- C2 GameState 字段与取值 ---
console.log('\n[C2] GameState 校验');
const st = { state: 'playing', distance: 12.5, score: 30, hp: 3, coins: 1, onGround: true };
let parsed = null, parseErr = '';
try { parsed = validateState(st); } catch (e) { parseErr = e.message; }
ok('合法状态通过', parsed && parsed.state === 'playing', parseErr);
ok('缺字段报 BAD_PARAMS', throwsCode(() => validateState({ ...st, coins: undefined }), ERR.BAD_PARAMS));
ok('类型不符报 BAD_PARAMS', throwsCode(() => validateState({ ...st, onGround: 1 }), ERR.BAD_PARAMS));
ok('多出字段报 BAD_PARAMS', throwsCode(() => validateState({ ...st, extra: 1 }), ERR.BAD_PARAMS));
ok('state 取值越界报 BAD_PARAMS', throwsCode(() => validateState({ ...st, state: 'idle' }), ERR.BAD_PARAMS));
ok('hp 越界报 BAD_PARAMS', throwsCode(() => validateState({ ...st, hp: 4 }), ERR.BAD_PARAMS));

// --- C3 数值范围 ---
console.log('\n[C3] 数值范围');
ok('score=999999 合规', checkScore(999999) === 999999);
ok('score=1000000 越界', throwsCode(() => checkScore(1000000), ERR.BAD_PARAMS));
ok('score 小数报错', throwsCode(() => checkScore(1.5), ERR.BAD_PARAMS));
ok('frames=3600 合规', checkFrames(3600) === 3600);
ok('frames=3601 越界', throwsCode(() => checkFrames(3601), ERR.BAD_PARAMS));
ok('frames 非整数报错', throwsCode(() => checkFrames('600'), ERR.BAD_PARAMS));

// --- C4 SaveRecord 字段（含故意改错字段名的检查） ---
console.log('\n[C4] SaveRecord 校验');
const rec = { version: 2, best: 120, bestDistance: 88, coins: 9, unlocked: ['classic'], skin: 'classic', played: true };
ok('合规存档无问题', validateSaveRecord(rec).length === 0);
ok('字段名改成 bestScore 被识别', validateSaveRecord({ ...rec, bestScore: rec.best, best: undefined }).some(m => /best/.test(m)));
ok('version 不等于 2 被识别', validateSaveRecord({ ...rec, version: 1 }).some(m => /version/.test(m)));
ok('skin 不在 unlocked 内被识别', validateSaveRecord({ ...rec, skin: 'neon' }).some(m => /skin/.test(m)));
ok('unlocked 缺 classic 被识别', validateSaveRecord({ ...rec, unlocked: ['neon'] }).some(m => /classic/.test(m)));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
