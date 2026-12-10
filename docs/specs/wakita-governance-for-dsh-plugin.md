# wakita-governance-for-dsh 独立插件

**日期**: 2026-12-02
**状态**: 开发完成
**完成日期**: 2026-12-02
**关联**: [DSH 适配方案](../dsh-适配方案.md)、[Codex 适配改进设计](codex-adaptation-redesign.md)

## 摘要

把临时仓库 `wakita-plugins-dsh` 的治理 bundle 迁入主仓库，作为第四个独立插件 `plugins/wakita-governance-for-dsh/`。
DSH 的扩展点是进程内 Host 插件，不是 `hooks.json`：插件以 `package.json` + `cordis.patch.yml` 声明，
`index.js` 在 `apply()` 中注册危险操作拦截、写操作审计、工作规范、`/audit` `/lock` 命令、`using-wakita` 技能和四个子代理角色。
角色正文、危险命令规则、工作规范仍由同步脚本从 ZCode 源生成，避免双份维护。

## 背景与目标

- 问题：旧方案把 DSH 版做成独立仓库，角色/规则/技能与主仓库双份维护，漂移难发现，安装源也不统一。
- 目标：与 `wakita-governance`（ZCode）、`wakita-governance-for-codex`（Codex）并列，新增 `wakita-governance-for-dsh`（DSH），可独立安装/启停。
- 本次范围：只做治理插件；39 个领域技能（toolkit）后续再议，不复制进本插件。

## 方案

- `plugins/wakita-governance-for-dsh/` 即 DSH bundle 根（不套 `bundles/` 子层），结构与旧 `bundles/wakita-governance-dsh` 一致。
- 沿用本机 DSH `0.2.3-alpha.2` 已验证扩展点：
  `ctx.tools.guard()`、`'tools/result'`、`ctx.systemPrompt.section()`、`ctx.commands.register()`、`ctx.skills.register()`、
  4 个 `@deepseek-ai/dsh-agent-preset` + 4 个 `@deepseek-ai/dsh-tool-subagent`。
- 包名/插件名 `wakita-governance-for-dsh`；preset persona 引用 `wakita-governance-for-dsh/preset-role`；角色工具名保持
  `wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace`。
- 运行数据放 `$DSH_HOME/wakita/`（沿用旧 bundle，不写插件目录）。
- 不登记 `.claude-plugin/marketplace.json`：DSH 不读该协议，安装走插件页 / `plugin_manager`。
- 旧仓库 `wakita-plugins-dsh` 保留归档，本仓库 README 标注替代关系；本期不删除。

## 技术要点 ★

### 涉及文件

- `plugins/wakita-governance-for-dsh/package.json` — DSH bundle 清单（`dsh.bundle.patch` + `engines.dsh`）
- `plugins/wakita-governance-for-dsh/cordis.patch.yml` — Host 插件行 + 4 个角色 preset + 4 个委派工具行
- `plugins/wakita-governance-for-dsh/index.js` — guard / 审计 / 规范 / 命令 / using-wakita 注册
- `plugins/wakita-governance-for-dsh/preset-role.mjs` — 角色 preset 的 persona 行
- `plugins/wakita-governance-for-dsh/lib/state.mjs` — 运行态数据（审计日志、保护清单、规则匹配）
- `plugins/wakita-governance-for-dsh/lib/skill-frontmatter.mjs` — SKILL.md frontmatter 解析
- `plugins/wakita-governance-for-dsh/data/{rules,prompt}.json` — 脚本生成
- `plugins/wakita-governance-for-dsh/roles/*.md`、`skills/using-wakita/SKILL.md` — 脚本生成
- `plugins/wakita-governance-for-dsh/locale/{zh,en}.json`、`docs/DETAIL.md`、`icon.png`
- `plugins/wakita-governance-for-dsh/scripts/sync-from-zcode.py` — 从 `plugins/wakita-governance` 同步并改写
- `plugins/wakita-governance-for-dsh/scripts/smoke-test.mjs` — 不依赖 DSH 运行时的冒烟测试
- `plugins/wakita-governance-for-dsh/README.md`、`docs/dsh-安装与使用.md` — 安装、验证、边界
- `AGENTS.md`、`README.md` — 四插件架构与目录说明

### 数据结构

```json
// data/rules.json
{"dangerousCommands": [["<regex>", "<原因>"]], "defaultProtectedFiles": [], "protectedFileMsg": "..."}
// data/prompt.json
{"norms": "...", "hints": [{"id": "packaging", "keywords": [], "text": "..."}]}
// audit.log（JSONL）
{"ts": "...", "tool": "pwsh", "summary": "git-commit", "command": "...", "error": true}
```

### 关键约束

- guard 同步执行、fail-open；审计写入失败不影响工具结果；`/lock` 只接受仓库内相对路径（拒绝 `..` 与绝对路径）。
- 生成 `using-wakita` 与工作规范时，必须把 ZCode 专有词替换为 DSH 等价物：
  `EnterPlanMode` → DSH Plan 模式（`/plan`）；`SendMessage` + `agentId` → `send_message` + 子代理名；
  `~/.zcode/agents` / `/subagent-create` → 角色随插件安装。脚本生成后断言无残留。
- 只读角色是工具级裁剪（不注册 `write`/`edit`）+ persona 约束，不是硬沙箱。
- `engines.dsh` 锁 `^0.2.3-alpha.2`（本机实测版本）。
- 不复制 toolkit 技能；`using-wakita` 中 brainstorm/clean-home 的依赖在 README 与技能中注明需另装。

## 备选方案

| 方案 | 优势 | 劣势 | 落选原因 |
|------|------|------|----------|
| 继续用独立仓库 | 不动主仓库 | 双份维护、安装源分裂 | 用户要求独立插件 |
| 治理+技能塞一个插件 | 只装一次 | 与三插件架构不符、技能副本 | 用户选择只做治理 |
| 复用 Python hooks 子进程 | 规则零重写 | 每次 50–150ms、依赖 Python、guard 不可用 | 原生 guard 更稳更快 |

## 影响范围

- 只新增目录与文档，不改现有三个插件行为。
- 旧仓库保留归档，后续由用户决定是否删除。
- 版本更新规范暂不覆盖 DSH 插件（DSH 无 marketplace 自动检测，重装/重载即生效）。

## 验收

1. `node --check` 通过 `index.js` / `preset-role.mjs` / `lib/*.mjs`；`node scripts/smoke-test.mjs` 通过。
2. 同步脚本可重复运行：规则 14 条、角色 4 个、`using-wakita` 1 个，无 ZCode 专有词残留。
3. 文档说明安装（插件页 / `plugin_manager` 本地目录）、验证清单、能力边界与已知限制。
4. auditor 审查无高置信度问题。

## 待确认

- [ ] commit 中文提醒、关键词提示（`tools/post-execute` / `agent/pre-step`）是否后续版本补齐（本期沿用旧 bundle 已知限制）
- [ ] 旧仓库是否归档/删除（本期不改动旧仓库）
