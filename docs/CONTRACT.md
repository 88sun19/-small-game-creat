# 契约（v1）

本文件是测试与工具的唯一依据。**改字段先改这里，再改代码**；测试只读本文件，不读实现。

## 1. 工具返回值 ToolResult

所有工具调用都返回一个 JSON 对象，字段固定为六个，不多不少。

| 字段 | 类型 | 说明 |
|---|---|---|
| `ok` | boolean | 是否成功 |
| `tool` | string | 工具名，与调用时一致 |
| `ts` | string | ISO 8601 时间，可被 `Date.parse` 解析 |
| `data` | object \| null | 成功时为对象，失败时必须为 `null` |
| `error` | object \| null | 成功时必须为 `null` |
| `error.code` | string | 失败时必填，取值见下表 |
| `error.message` | string | 失败时必填，给人看的一句话 |

### 1.1 错误码白名单

| code | 何时使用 |
|---|---|
| `BAD_PARAMS` | 参数缺失、类型不对、超出约定范围 |
| `DENIED` | 操作不在 `tools/policy.json` 的允许清单内，或命中拒绝规则 |
| `NOT_FOUND` | 目标资源不存在 |
| `GAME_NOT_READY` | 页面未加载完成，读不到游戏状态 |
| `INTERNAL` | 以上都不是的实现侧异常 |

不在这五个值里的 `code` 一律视为契约违约，测试必须失败。

## 2. 游戏状态 GameState

工具 `state` 的 `data` 字段。

| 字段 | 类型 | 约束 |
|---|---|---|
| `state` | string | 只能是 `menu` / `playing` / `paused` / `over` |
| `distance` | number | ≥ 0，单位米 |
| `score` | number | 0 ≤ score ≤ 999999，整数 |
| `hp` | number | 0 ≤ hp ≤ 3，整数 |
| `coins` | number | ≥ 0，整数 |
| `onGround` | boolean | 角色是否站在地面上 |

字段齐全、类型正确、取值在约束内，才算合法状态；缺字段或多字段都算违约。

## 3. 工具 `run` 的参数

| 参数 | 类型 | 约束 |
|---|---|---|
| `frames` | number | 整数，1 ≤ frames ≤ 3600（60fps 下最长 60 秒） |

超出 3600 或不是整数 → `BAD_PARAMS`，不进入游戏执行。

## 4. 存档记录 SaveRecord

`localStorage` 中 `endless_runner_save_v1` 的值，JSON 解析后：

| 字段 | 类型 | 约束 |
|---|---|---|
| `version` | number | 必须等于 2 |
| `best` | number | ≥ 0 整数 |
| `bestDistance` | number | ≥ 0 整数 |
| `coins` | number | ≥ 0 整数 |
| `unlocked` | string[] | 至少含 `classic` |
| `skin` | string | 必须属于 `unlocked` |
| `played` | boolean | — |

解析失败、缺字段、类型不符，都按“存档损坏”处理：保留一份 `<key>.broken` 原文备份，然后回落到默认值，不允许抛异常打断游戏。

## 5. 变更记录

| 日期 | 版本 | 变更 |
|---|---|---|
| 2026-12-02 | v1 | 初版，随报告 05 建立 |
