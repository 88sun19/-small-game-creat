#!/usr/bin/env node
// 质量门禁：一条命令跑完全部检查。任一项失败则整体非 0 退出。
// 用法：node scripts/gate.mjs
// 原则：门禁本身不许为了变绿而改判定；确有错时单独提交修改并写理由（见 AGENTS.md R3）。
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const STEPS = [
  { name: '规则（范围/密钥/依赖/断言基线）', cmd: 'node', args: ['scripts/check-rules.mjs', '--all'] },
  { name: '格式（JSON/缩进/行尾）', cmd: 'node', args: ['scripts/check-format.mjs'] },
  { name: '契约测试（22 项）', cmd: 'node', args: ['tests/contract.test.mjs'] },
  { name: '冒烟测试（10 项）', cmd: 'node', args: ['tests/smoke.mjs'] },
  { name: '手感测试（土狼时间/落地缓冲）', cmd: 'node', args: ['tests/feel.test.mjs'] },
  { name: '节奏与障碍测试（19 项）', cmd: 'node', args: ['tests/pacing.test.mjs'] },
  { name: '掉坑测试（宽度/空中恢复/无法返回 8 项）', cmd: 'node', args: ['tests/pit.test.mjs'] },
  { name: '金币轨迹测试（物理弧线/水平高度 6 项）', cmd: 'node', args: ['tests/coin.test.mjs'] },
  { name: '手机竖屏测试（提示/继续/触屏 5 项）', cmd: 'node', args: ['tests/mobile.test.mjs'] },
  { name: '动效测试（减少动效偏好）', cmd: 'node', args: ['tests/motion.test.mjs'] },
];

const results = [];
const t0 = Date.now();

for (const step of STEPS) {
  console.log('\n' + '='.repeat(64));
  console.log('▶ ' + step.name + '  —  ' + step.cmd + ' ' + step.args.join(' '));
  console.log('='.repeat(64));
  const r = spawnSync(step.cmd, step.args, { cwd: ROOT, stdio: 'inherit', shell: false });
  const ok = r.status === 0;
  results.push({ name: step.name, ok, code: r.status });
  if (!ok) {
    console.log(`\n✗ 门禁在「${step.name}」失败（退出码 ${r.status}），后续步骤不再执行`);
    break;
  }
}

console.log('\n' + '='.repeat(64));
console.log('门禁汇总');
console.log('='.repeat(64));
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : '（退出码 ' + r.code + '）'}`);
const failed = results.filter(r => !r.ok);
console.log(`\n${failed.length ? '结果：不通过' : '结果：全部通过'}  ·  用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(failed.length ? 1 : 0);
