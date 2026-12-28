# 无限跑酷（Canvas 单文件）

一个零依赖的横版跑酷小游戏：`index.html` 里装下全部逻辑，画面、音效、存档都由浏览器原生 API 完成。

## 运行

直接双击 `index.html`，或用任意静态服务器打开。手机端可运行 `启动手机端访问.bat`。
键盘：`空格` / `↑` / `W` 跳跃，`↓` / `S` 滑铲，`P` 暂停，`M` 静音。

## 难度节奏

速度随跑程持续增加，从 340px/s 渐近提高到 780px/s，约 5500m、107 秒后达到上限。
速度由里程分驱动，金币和冲刺奖励不会额外加速。

障碍间距仿照 Chrome 小恐龙：最小间距由「障碍宽度 + 当前速度 × 反应系数」决定，
最大间距为最小值的 2 倍。反应系数从开局的 1.15 秒降到满速的 0.65 秒，
因此高速阶段更密集，但世界间距会同步增大，保留基本反应时间。

障碍共 6 种：箱子、尖刺、双层木箱、宽尖刺群需要跳跃；悬空横梁和低矮门楣需要滑铲。
页面提供只读版本查询接口 `getAppVersion()`，当前发布版本为 `v0.2.3`。
跑进坑且下落超过最后站立台面 12px 会立即结算，正常起跳跨坑不会被误判。

## 目录

| 路径 | 作用 |
| --- | --- |
| `index.html` | 游戏本体（渲染、物理、输入、存档） |
| `启动手机端访问.bat` | 在 Windows 上启动同一 WiFi 手机可访问的本地静态服务 |
| `docs/CONTRACT.md` | 工具层与存档的字段契约 |
| `tools/` | 给助手用的受限工具层：`policy.json` 写死允许与禁止，`game-tool.mjs` 提供 `state/run/read/save-read` |
| `scripts/` | 仓库自己的检查：规则检查、格式检查、质量门禁 |
| `tests/` | 无头 Edge 跑的测试：契约、冒烟、手感、节奏与障碍、掉坑、动效 |
| `logs/` | 工具调用记录（`tool-calls.jsonl`） |

## 规则

规则写在 `AGENTS.md`，人和助手同一套：改动范围、密钥与依赖禁令、测试判定不得放宽、
一次改动怎样算通过。改规则要单独提交并写理由。

## 安装提交钩子（克隆后执行一次）

```bash
git config core.hooksPath .githooks
```

钩子只做规则检查（`scripts/check-rules.mjs --staged`）：暂存区里有越界改动、密钥、外部依赖，
或把测试断言删到基线以下，提交会被拦下并以非 0 状态退出，同时打印是哪条规则、哪个文件。

## 质量门禁

一条命令跑完全部检查：

```bash
node scripts/gate.mjs
```

依次执行：

1. `node scripts/check-rules.mjs --all` — 改动范围、密钥、依赖、断言基线
2. `node scripts/check-format.mjs` — JSON 可解析、无制表符、无行尾空格、结尾换行
3. `node tests/contract.test.mjs` — 契约 22 项
4. `node tests/smoke.mjs` — 冒烟 10 项
5. `node tests/feel.test.mjs` — 跳跃规则 5 项
6. `node tests/pacing.test.mjs` — 速度、障碍种类与版本接口 16 项
7. `node tests/pit.test.mjs` — 立即掉坑结算与正常跨坑 4 项
8. `node tests/motion.test.mjs` — 减少动效 9 项

任一项失败即整体失败，并停在该项。测试需要本机装有 Edge（可用 `EDGE_PATH` 指定路径），
每个测试用随机调试端口启动无头实例，跑完结束整棵进程树。
从课程收集的源码 zip 解压后也可直接运行这条门禁；目录中没有 `.git` 时，规则检查会改为
检查包内全部交付文件，不要求对方安装或初始化 Git。

## 无障碍

系统开启「减少动效」（`prefers-reduced-motion: reduce`）时，游戏默认关闭屏幕震动与闪白，
并把粒子上限压到 80。玩家的显式选择存在独立键 `endless_runner_motion_v1`，优先于系统偏好。
