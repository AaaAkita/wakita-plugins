# wakita-governance-for-dsh v0.2：提交信息中文提醒与关键词动态提示

**日期**: 2026-12-10
**状态**: 开发完成
**完成日期**: 2026-12-10
**关联**: [wakita-governance-for-dsh 插件](wakita-governance-for-dsh-plugin.md)、[DSH 安装与使用](../dsh-安装与使用.md)

## 摘要

补上 v0.1 明确留空的两项能力：`git commit` 提交信息无中文时给模型一条提醒；用户 prompt 命中「打包」「清理房间」等关键词时动态追加领域提示。
两者都走 DSH 原生 waterfall 扩展点（`tools/post-execute` / `agent/pre-step`），不新增常驻 token，不改动现有 guard、审计、规范与命令注册。

## 背景与目标

- 问题：v0.1 把 ZCode 的 PostToolUse / UserPromptSubmit 两项行为标为「未实现」（见 `plugins/wakita-governance-for-dsh/docs/DETAIL.md:66-67`），DSH 侧缺了提交信息规范与领域提示的兜底。
- 用户：在 DSH 里用 wakita 工作流的本人；提交信息改中文、打包与结构审查场景需要被主动提醒。
- 成功标准：英文提交信息提交后模型能收到提醒并改用中文；发「打包 exe」「清理房间」类诉求时模型在动手前看到对应领域提示；普通诉求不受影响，无额外 token 常驻。

## 方案

- 提交提醒：监听 `tools/post-execute`（waterfall），先 `await next()` 拿下游决策，再判断 `exec` 是否为 shell 工具的 `git commit` 且提交信息无中文字符，命中则把一条 `notice` 用户消息并入 `additionalContexts`。
- 关键词提示：监听 `agent/pre-step`（waterfall），`await next()` 后若决策为 `enter`，取本次进入步骤的用户消息，命中 `data/prompt.json` 的 hints 关键词就追加一条提示消息；同一条用户消息只提示一次。
- 两者都 fail-open：任何异常只 `logger.warn`，原样返回下游决策。

依据（本机 0.2.3-alpha.2 实测契约）：

- `PostToolDecision = { kind:'accept', content?, value?, additionalContexts?: UserMessage[] } | { kind:'block', feedback, info?, additionalContexts? }`（`cordis_inspect` Host Event `tools/post-execute`）。
- `PreStepDecision = { kind:'reject' } | { kind:'enter', messages: UserMessage[], startsRequestSeries?: true }`（Host Event `agent/pre-step`）。
- 消息形状 `MessageBase = { id, content: ContentBlock[], source }`，普通用户消息由 `source:{kind, form:'notice', summary}` 标成合成提示（`@deepseek-ai/dsh-llm/src/message.ts:120-140,164-189`）；官方同类做法见 `@deepseek-ai/dsh-repeat-tool-reminder/src/index.ts:196-231` 与 `@deepseek-ai/dsh-agent/src/model-selection.ts:134-170`。

## 技术要点 ★

### 涉及文件

- `plugins/wakita-governance-for-dsh/index.js` — 新增 `registerCommitReminder()`、`registerPromptHints()`，在 `apply()` 里注册（现有 `index.js:188-202`）
- `plugins/wakita-governance-for-dsh/lib/reminders.mjs` — 新增：提交信息解析、中文判定、关键词匹配、消息构造（纯函数，便于单测）
- `plugins/wakita-governance-for-dsh/data/prompt.json` — 已含 `hints[{id,keywords,text}]`，本期只消费不改结构
- `plugins/wakita-governance-for-dsh/scripts/smoke-test.mjs` — 增加纯函数用例
- `plugins/wakita-governance-for-dsh/docs/DETAIL.md`、`README.md`、`docs/dsh-安装与使用.md` — 删掉「未实现」条目、补验证步骤
- `plugins/wakita-governance-for-dsh/package.json` — 版本 `0.1.0` → `0.2.0`

### 数据结构

```js
// lib/reminders.mjs
export function parseCommitMessage(command)   // -> string | undefined（取 -m 后的字面量信息；-F/$(cat …)/@file 解析不到就返回 undefined）
export function hasChinese(text)              // -> boolean（/[一-鿿]/ 命中）
export function matchHint(promptText, hints)  // -> {id, text} | undefined（大小写不敏感，子串匹配）
export function noticeMessage(text, kind, summary) // -> UserMessage（id = randomUUID()，source = {kind, form:'notice', summary≤120}）
```

### 关键约束

- 必须先 `await next()` 再改写决策；下游若返回 `kind:'block'`，只在其 `additionalContexts` 上追加，不改 `feedback`/`info`。
- `agent/pre-step` 只在 `decision.kind === 'enter'` 时追加；`reject` 与 `signal.aborted` 原样返回。
- 同一条用户消息只提示一次：按 `message.id` 在 `WeakMap<Agent, Set<MessageId>>` 去重，避免一个回合的多个 step 反复注入。
- 提交信息解析不到（`git commit -F`、`-m "$(cat …)"`、`@file`、交互式编辑器、`--amend` 无 `-m`）时不提醒，宁可漏报不误报；命令被信号杀死（`[killed by signal: X]`）或非零退出（`[exit code: N]`）时也不提醒。
- 提示文本原样取 `data/prompt.json`，不在这里重复维护规范文案。
- 消息 `source.kind` 用自定义值（`wakita-commit-reminder` / `wakita-hint`）+ `form:'notice'` + `summary`（≤120 字符），与官方 notice 约定一致；渲染效果需实测。
- 全部 fail-open：异常只 warn，绝不阻断工具调用或步骤。

## 备选方案

| 方案 | 优势 | 劣势 | 落选原因 |
|------|------|------|----------|
| 用 `systemPrompt.section()` 动态刷新 | 不改消息流 | 系统提示在会话内不稳定，刷新语义重 | 提示是「本次诉求相关」，不适合常驻 |
| 在 `tools/post-execute` 里改 `content` 追加提醒 | 模型必看到 | 污染工具结果原文、审计失真 | 官方明确用 additionalContexts |
| 用 `agent.inject()` | 简单 | 成本高、额外落事件 | 官方 notice 模式更轻 |

## 影响范围

- 只改 `wakita-governance-for-dsh`；不改 profile 结构、不改其它三个插件。
- 每条命中的提示会作为一条模型可见消息进入历史（append-only，不破坏 KV cache 前缀）。
- 需重载插件并在新会话验证；旧会话不回溯。

## 验收

1. `node --check index.js lib/reminders.mjs` 通过；`node scripts/smoke-test.mjs` 通过（含新增纯函数用例）。
2. 临时仓库 `git commit -m "add feature"` → 下一条模型消息能看到中文提醒；`git commit -m "修复 bug"` 无提醒。
3. 发「帮我打包成 exe」→ 本回合出现打包提示；发「清理房间」→ 出现 clean-home 提示；发普通诉求 → 无提示。
4. 同一诉求连续多 step 只提示一次。

## 待确认

- [x] 自定义 `source.kind` 的 notice 消息在 Web UI 的呈现：装后实机验证通过——临时仓库 `git commit -m "add feature"` 后，下一步可见 `⚠️ [wakita 规范] commit message 未检测到中文：add feature …`，按普通合成用户消息渲染，无需回退 `source.kind: 'user'`。
- [ ] 关键词提示的端到端呈现（发「帮我打包成 exe」→ 出现 pyinstaller 提示）在真实用户轮次中由用户侧确认；mock Host 集成用例已覆盖注入行为。
