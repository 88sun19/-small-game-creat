# AGENTS.md — 本仓库的规则（人和助手同一套）

本项目是**零依赖**的单文件 Canvas 跑酷游戏：`index.html` 一个文件装下全部逻辑，
`tests/` 用无头 Edge 跑，`tools/` 是我给助手用的受限工具层（`policy.json` 里写死了允许与禁止）。

下面四条规则对我和助手同等生效。每条都写清由哪一项检查把关；没有检查、只能靠自觉的，如实注明。

## R1 允许改动的范围

- 允许：`index.html`、`assets/`、`docs/`、`tests/`、`tools/`、`scripts/`、`logs/`，以及根目录的
  `AGENTS.md`、`README.md`、`CONTEXT.md`、`.gitignore`、`.githooks/`、`启动手机端访问.bat`。
- 禁止改动：`face_landmarker.task`（第三方模型二进制，改了就不可复现）、`*.jpg`/`*.png` 原始素材、
  `.git/` 内部文件。
- 把关：`scripts/check-rules.mjs` 逐一比对暂存文件路径，越界即非 0 退出。

## R2 密钥与依赖

- 不得把任何密钥、口令、令牌、`Bearer` 串写进仓库（含注释、文档、日志示例）。
- 不得新增第三方依赖：前端只用浏览器原生 API，脚本只用 Node 内置模块。这条来自实验 5 的教训——
  当时差点为「跑个测试」引入一个 npm 包，最后用 `child_process` 起无头 Edge 解决，省掉整棵依赖树。
- 把关：`scripts/check-rules.mjs` 的密钥正则扫描 + 依赖白名单检查。

## R3 测试的判定标准不得放宽

- `tests/` 里既有的断言可以改写法，但**断言条数不得减少**，也不得为了过关把期望值改成实际值。
  需要改判定标准的，单独提交并在提交信息里写理由。
- 这条来自实验 4 的教训：当时契约测试改错字段后仍然全绿，等于测试没有守住约定。
- 把关：`scripts/check-rules.mjs` 读取 `tools/test-baseline.json`（每个测试文件的断言条数基线），
  少于基线即失败。

## R4 一次改动怎样算通过

按顺序执行，任一失败即视为未完成：

1. `node scripts/check-rules.mjs --all`（R1/R2/R3）
2. `node scripts/check-format.mjs`（JSON 可解析、无制表符、行尾无空格、文件以换行结尾）
3. `node tests/contract.test.mjs`（22 项）
4. `node tests/smoke.mjs`（10 项，主路径 + 失败路径）
5. `node tests/feel.test.mjs`（跳跃：土狼时间、落地缓冲、空中无一段跳）
6. `node tests/motion.test.mjs`（系统「减少动效」偏好生效）

一条命令跑完全部：`node scripts/gate.mjs`。
钩子：`.githooks/pre-commit` 调用第 1 步，暂存区里有越界改动或密钥就拦下提交。

安装钩子（克隆后执行一次）：

```bash
git config core.hooksPath .githooks
```

## R5 改动范围怎么写

每个提交在信息里写清「改了哪些文件」，一条改动一行。范围超出 R1 的，必须先改 R1 并说明理由，
不允许先斩后奏。
