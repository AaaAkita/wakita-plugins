# 插件命名统一：原始名 + 宿主后缀

**日期**: 2026-12-10
**状态**: 开发完成
**完成日期**: 2026-12-10
**关联**: [wakita-governance-for-dsh 插件](wakita-governance-for-dsh-plugin.md)、[wakita-toolkit-for-dsh](wakita-toolkit-for-dsh.md)、[Codex 适配](codex-adaptation-redesign.md)

## 摘要

把插件名统一成「原始名 + 宿主后缀」：原始名是 `wakita-governance`（管理）与 `wakita-toolkit`（工具箱），ZCode 保持原名，Codex 版加 `-for-codex`，DSH 版加 `-for-dsh`。
同步改目录名、包名、DSH bundle row/persona 引用、Codex 插件清单与数据目录、日志前缀、文档与已装实例。

## 背景与目标

- 问题：现状命名不成体系——Codex 叫 `wakita-governance-for-codex`（丢了「管理」这个原始名），DSH 技能包叫 `wakita-toolkit-for-dsh`（后缀是 `-dsh` 而不是 `-for-dsh`）。
- 目标：五个插件名字一眼看出「是哪类工具 + 给哪个宿主」：

| 类别 | ZCode | Codex | DSH |
|---|---|---|---|
| 管理 | `wakita-governance` | `wakita-governance-for-codex` | `wakita-governance-for-dsh` |
| 工具箱 | `wakita-toolkit`（ZCode/Codex 共用） | 同左 | `wakita-toolkit-for-dsh` |

## 方案

- 目录与包名一致：`plugins/wakita-governance-for-codex/`、`plugins/wakita-governance-for-dsh/`、`plugins/wakita-toolkit-for-dsh/`。
- 显示名：`Wakita 管理 for Codex` / `Wakita 管理 for DSH` / `Wakita 工具箱 for DSH`（locale `meta.title`、Codex `interface.displayName`）。
- 版本号不变（只改名）：`1.0.0` / `0.2.0` / `0.1.0`。
- 运行数据目录跟着新名字：Codex `~/.codex/wakita-governance-for-codex/`（迁移时把旧目录整体搬过去）。

## 技术要点 ★

### 涉及文件

- 目录改名：`git mv plugins/wakita-governance-for-codex plugins/wakita-governance-for-codex`、`plugins/wakita-governance-for-dsh → wakita-governance-for-dsh`、`plugins/wakita-toolkit-for-dsh → wakita-toolkit-for-dsh`
- 名称替换（全仓库，按 `git ls-files`）：`wakita-toolkit-for-dsh` → `wakita-toolkit-for-dsh`、`wakita-governance-for-dsh` → `wakita-governance-for-dsh`、`wakita-governance-for-codex` → `wakita-governance-for-codex`
- DSH：`package.json` name、`cordis.patch.yml` 的 row id/name 与 `*/preset-role` 引用、`index.js`/`lib/state.mjs` 日志前缀、`preset-role.mjs` 注释、`scripts/sync-from-zcode.py` 头部与生成文本（改完重跑生成 `roles/`、`data/`、`skills/using-wakita`）
- 技能包：`package.json`、`cordis.patch.yml`、`index.js`、`scripts/sync-from-toolkit.py` 头部、README/DETAIL（改完重跑生成 `skills/`、`data/manifest.json`）
- Codex：`.codex-plugin/plugin.json` name/displayName、`hooks/common.py` 数据目录、README、`docs/codex-子智能体方案.md`、`.claude-plugin/marketplace.json` 的 name/source
- 文档：`AGENTS.md`、`README.md`、`docs/dsh-安装与使用.md`、`docs/dsh-适配方案.md`（历史分析稿**保留旧名**）、`docs/specs/*` 中涉及路径的引用
- 已装实例：先 `remove_bundle` 旧的 DSH 两个 bundle，再 `install_bundle` 新目录；Codex 刷新市场后重装并重新信任钩子

### 关键约束

- 替换顺序必须从长到短（`wakita-toolkit-for-dsh` → `wakita-governance-for-dsh` → `wakita-governance-for-codex`），避免子串互相污染。
- `docs/dsh-适配方案.md` 是历史分析稿，保留旧 bundle 名，不参与替换。
- DSH 同名技能「先注册者胜」：旧 bundle 必须先移除，否则旧技能占名、新插件静默失效。
- Codex 侧改名会换掉插件 id 与钩子信任键，重装后必须在 `/hooks` 重新信任；旧 `hooks.state` 条目失效可忽略。
- 生成物不手改：改名后必须重跑两个同步脚本，让 `roles/`、`data/`、`skills/` 与新名字一致。

## 影响范围

- 五个插件的名字、目录与文档引用；不改任何行为逻辑、不加功能。
- 已装实例：DSH 由本次直接迁移；Codex 需要一次「刷新市场 + 重装 + 重新信任钩子」。
- 旧 Codex 缓存目录与旧 config 条目可能残留，属于无害脏数据。

## 验收

1. 三个目录与 `package.json`/`plugin.json` 名字一致；DSH `cordis.patch.yml` 无旧名字残留。
2. `python .../sync-from-zcode.py`、`python .../sync-from-toolkit.py` 各跑两遍无差异；两个 `smoke-test.mjs` 通过。
3. DSH profile 只剩新名字的两个 bundle 且 `active`；skill 目录仍 39 个、`using-wakita` 正常。
4. Codex 插件清单 `name` 为 `wakita-governance-for-codex`，市场条目 source 指向新目录；推送到远端后可在 Codex 刷新并重装。
5. `git grep` 无 `wakita-governance-for-codex|wakita-governance-for-dsh|wakita-toolkit-for-dsh` 残留（历史分析稿除外）。

## 待确认

- [ ] Codex 的钩子信任无法由脚本代劳，重装后由用户在 `/hooks` 手动确认。
- [x] DSH 已迁移完成：profile 依赖与 bundles 列表只剩 `wakita-governance-for-dsh` / `wakita-toolkit-for-dsh`，技能目录仍 39 个、`using-wakita` 正常。
- [x] Codex 运行数据目录已迁到 `~/.codex/wakita-governance-for-codex/`（审计日志 41 KB 保留）。
