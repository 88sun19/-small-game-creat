#!/usr/bin/env node
// 格式检查：JSON 必须可解析；文本文件不得用制表符缩进、不得有行尾空格、必须以换行结尾。
// 只查仓库里由人/助手改的文本，不查 logs/ 与 .git/。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const TARGET_DIRS = ['scripts', 'tests', 'tools', 'docs'];
const ROOT_FILES = ['index.html', 'AGENTS.md', 'README.md', 'CONTEXT.md'];
const TEXT_EXT = ['.mjs', '.js', '.json', '.md', '.html', '.txt'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (TEXT_EXT.includes(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

const files = ROOT_FILES.map(f => path.join(ROOT, f)).filter(fs.existsSync);
for (const d of TARGET_DIRS) walk(path.join(ROOT, d), files);

const fails = [];
for (const abs of files) {
  const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
  const src = fs.readFileSync(abs, 'utf8');
  if (path.extname(abs) === '.json') {
    try { JSON.parse(src); } catch (e) { fails.push(`${rel}  —  JSON 解析失败：${e.message}`); continue; }
  }
  const lines = src.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (/^\t| \t/.test(line)) fails.push(`${rel}:${i + 1}  —  使用了制表符缩进`);
    if (/[ \t]+$/.test(line)) fails.push(`${rel}:${i + 1}  —  行尾多余空格`);
  });
  if (!src.endsWith('\n')) fails.push(`${rel}  —  文件未以换行结尾`);
}

console.log(`格式检查：${files.length} 个文件`);
if (fails.length) {
  console.log('结果：不通过（' + fails.length + ' 处）');
  fails.slice(0, 20).forEach(f => console.log('  ✗ ' + f));
  if (fails.length > 20) console.log(`  …另有 ${fails.length - 20} 处`);
  process.exit(1);
}
console.log('结果：通过（JSON 可解析 / 无制表符 / 无行尾空格 / 结尾换行）');
