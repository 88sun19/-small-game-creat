#!/usr/bin/env node
// 规则检查：对应 AGENTS.md 的 R1（改动范围）、R2（密钥与依赖）、R3（断言不得放宽）。
// 违反任一规则时以非 0 状态退出，并打印「哪条规则、哪个文件、什么原因」。
// 用法：
//   node scripts/check-rules.mjs --staged   # 只查暂存区（提交钩子用）
//   node scripts/check-rules.mjs --all      # 查暂存区 + 工作区已跟踪文件的改动（门禁用）
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const MODE = process.argv.includes('--staged') ? 'staged' : 'all';

// ---- 规则数据（改规则就改这里，脚本不写死判断） ----
const ALLOW_PREFIX = [
  'index.html', 'assets/', 'docs/', 'tests/', 'tools/', 'scripts/', 'logs/',
  'AGENTS.md', 'README.md', 'CONTEXT.md', '.gitignore', '.githooks/', '启动手机端访问.bat',
];
const DENY_EXACT = ['face_landmarker.task'];
const DENY_PREFIX = ['.git/'];
const ROOT_ASSET_EXT = ['.jpg', '.jpeg', '.png'];
const SECRET_PATTERNS = [
  { name: '私钥块', re: /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/ },
  { name: '云厂商 AK', re: /AKIA[0-9A-Z]{16}/ },
  { name: '模型 key', re: /sk-[A-Za-z0-9]{16,}/ },
  { name: '键值型密钥', re: /(?:api[_-]?key|secret|passwd|password|access[_-]?token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i },
];
const NODE_BUILTIN = new Set([
  'assert', 'buffer', 'child_process', 'crypto', 'events', 'fs', 'http', 'https', 'net', 'os',
  'path', 'process', 'readline', 'stream', 'url', 'util', 'worker_threads', 'zlib', 'node:test',
]);
const BUILTIN_PREFIX = 'node:';

const fails = [];
const notes = [];
const fail = (rule, file, reason) => fails.push({ rule, file, reason });

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
}

function gitPaths(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
}

function inGitWorkTree() {
  try {
    return execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() === 'true';
  } catch {
    return false;
  }
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(abs, out);
    else if (entry.isFile()) out.push(path.relative(ROOT, abs).replace(/\\/g, '/'));
  }
  return out;
}

function changedFiles() {
  // 课程收集的是 git archive 源码包：解压后没有 .git，仍要能检查全部交付文件。
  if (!inGitWorkTree()) {
    if (MODE === 'staged') return [];
    notes.push('未发现 .git：按源码包模式检查全部交付文件');
    return walkFiles(ROOT);
  }
  const set = new Set();
  const staged = gitPaths(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']);
  staged.forEach(f => set.add(f));
  if (MODE === 'all') {
    const dirty = gitPaths(['diff', '--name-only', '--diff-filter=ACMR', '-z']);
    dirty.forEach(f => set.add(f));
  }
  return [...set];
}

// R1：改动范围
function checkScope(files) {
  for (const f of files) {
    if (DENY_EXACT.includes(f) || DENY_PREFIX.some(p => f.startsWith(p))) {
      fail('R1', f, '禁区文件，不允许改动');
      continue;
    }
    const atRoot = !f.includes('/');
    if (atRoot && ROOT_ASSET_EXT.some(e => f.toLowerCase().endsWith(e))) {
      fail('R1', f, '原始素材，不允许改动');
      continue;
    }
    const allowed = ALLOW_PREFIX.some(a => (a.endsWith('/') ? f.startsWith(a) : f === a));
    if (!allowed) fail('R1', f, '不在允许改动的目录清单内');
  }
}

// R2a：密钥扫描
function checkSecrets(files) {
  for (const f of files) {
    const abs = path.join(ROOT, f);
    let st;
    try { st = fs.statSync(abs); } catch { continue; }
    if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
    if (!/\.(html|js|mjs|json|md|txt|sh|bat)$/i.test(f) && path.basename(f) !== '.gitignore') continue;
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const p of SECRET_PATTERNS) {
        if (p.re.test(line)) fail('R2', f, `第 ${i + 1} 行命中「${p.name}」`);
      }
    });
  }
}

// R2b：依赖白名单（本项目零依赖）
function checkDeps(files) {
  const pkg = path.join(ROOT, 'package.json');
  if (fs.existsSync(pkg)) {
    const j = JSON.parse(fs.readFileSync(pkg, 'utf8'));
    const deps = Object.keys(j.dependencies || {}).concat(Object.keys(j.devDependencies || {}));
    if (deps.length) fail('R2', 'package.json', '新增依赖：' + deps.join(', '));
  }
  for (const f of files) {
    if (!/\.(mjs|js)$/.test(f)) continue;
    const abs = path.join(ROOT, f);
    if (!fs.existsSync(abs)) continue;
    const src = fs.readFileSync(abs, 'utf8');
    const specs = [...src.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*)['"]([^'"]+)['"]/g)].map(m => m[1]);
    for (const s of specs) {
      if (s.startsWith('.') || s.startsWith('/') || s.startsWith('node:')) continue;
      if (NODE_BUILTIN.has(s) || NODE_BUILTIN.has(s.replace(BUILTIN_PREFIX, ''))) continue;
      fail('R2', f, `引用了外部包「${s}」，本项目只允许 Node 内置模块`);
    }
  }
}

// R3：断言条数不得低于基线
function checkAssertBaseline(files) {
  const baselinePath = path.join(ROOT, 'tools', 'test-baseline.json');
  if (!fs.existsSync(baselinePath)) { notes.push('未找到 tools/test-baseline.json，跳过断言基线比对'); return; }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  for (const f of files) {
    if (!f.startsWith('tests/')) continue;
    const b = baseline[f];
    if (typeof b !== 'number') continue;
    const abs = path.join(ROOT, f);
    if (!fs.existsSync(abs)) { fail('R3', f, '测试文件被删除'); continue; }
    const src = fs.readFileSync(abs, 'utf8');
    const n = (src.match(/(?<![\w$])(?:check|ok)\s*\(/g) || []).length;
    if (n < b) fail('R3', f, `断言条数从基线 ${b} 降到 ${n}`);
  }
}

const files = changedFiles();
console.log(`规则检查（${MODE === 'staged' ? '暂存区' : '暂存区 + 工作区'}）：${files.length} 个文件`);
for (const f of files) console.log('  · ' + f);

checkScope(files);
checkSecrets(files);
checkDeps(files);
checkAssertBaseline(files);

if (notes.length) notes.forEach(n => console.log('  注意：' + n));

if (fails.length) {
  console.log('\n结果：不通过（' + fails.length + ' 项）');
  for (const f of fails) console.log(`  ✗ [${f.rule}] ${f.file}  —  ${f.reason}`);
  console.log('\n提交前请按 AGENTS.md 修正，或先改规则并说明理由。');
  process.exit(1);
}
console.log('\n结果：通过（R1 范围 / R2 密钥与依赖 / R3 断言基线）');
