# Wakita for DSH

把 ZCode 版的「行为管控 + 子智能体」改写为 DSH 原生扩展点。与 `wakita-governance`（ZCode）、`wakita-governance-for-codex`（Codex）并列，独立安装/启停。

## 提供什么

| 能力 | 原 ZCode 实现 | DSH 实现 |
|---|---|---|
| 危险操作拦截 | PreToolUse hook（Python 子进程） | `ctx.tools.guard()`：同步、单调，在审批之后仍必达 |
| 写操作审计 | PostToolUse hook → `audit.log` | 监听 `tools/result` → `$DSH_HOME/wakita/audit.log` |
| 提交信息中文提醒 | PostToolUse hook 的 `systemMessage` | `tools/post-execute` waterfall → 追加一条 `notice` 消息到 `additionalContexts` |
| 关键词领域提示 | UserPromptSubmit hook 命中关键词即注入 | `agent/pre-step` waterfall → 命中 `data/prompt.json` 的 hints 就追加一条 `notice` 消息 |
| 工作规范注入 | UserPromptSubmit hook 每条 prompt 注入 | `ctx.systemPrompt.section()` 常驻系统提示（只注入一次） |
| `/audit` | `commands/audit.md` 提示词 | `ctx.commands.register()` 原生命令 |
| `/lock` | `commands/lock.md` 提示词 | `ctx.commands.register()` 原生命令 |
| 4 个角色 | `~/.zcode/agents/*.md` | 4 个 agent preset + 4 个委派工具 |
| 模型注入脚本 | `inject-agent-model.py` | 不需要；改 patch 的 `agentOptions` 或 DSH 设置 |

## 拦截规则

来自 `plugins/wakita-governance/hooks/rules.py` 的规则快照（`data/rules.json`，由 `scripts/sync-from-zcode.py` 生成）：

- 递归删除根目录 / 家目录 / 盘符根、`%USERPROFILE%`；
- 强推 `main`/`master`；
- 裸 `git reset --hard`；
- `DROP TABLE/DATABASE/SCHEMA`、`TRUNCATE TABLE`；
- `chmod -R 777 /`、`mkfs`、`dd of=/dev/*`、fork bomb；
- 受保护文件（`/lock` 显式加入的清单）的 `write`/`edit`/`apply_patch`。

覆盖的 DSH 工具：`pwsh`、`bash`（命令参数 `command`）、`write`、`edit`（`file_path`）、`apply_patch`（补丁内的 `*** Add/Update/Delete File:` 行）。

## 提交提醒与关键词提示

两项都只往会话里追加一条模型可见的合成提示（`source.form: 'notice'`），不改工具结果原文、不阻断任何操作；插件侧异常一律降级为 `warn` 日志后原样返回下游决策（fail-open）。

- **提交信息中文提醒**：监听 `tools/post-execute`，先 `await next()` 拿下游决策，再判断条件：只对 `pwsh`/`bash` 生效、`result.isError === false`、且结果文本末尾没有失败标记（`[exit code: N]`（N>0）、`[exit code: null]`、负退出码、`[killed by signal: X]`）——DSH 里 shell 失败不算 `isError`，只在结果尾部追加标记。PTC 嵌套调用的 `exec.parent` 非空，直接跳过（已知限制：程序工具里跑的 `git commit` 不会提醒）。消息从命令里解析（支持 `-m "x"` / `-m 'x'` / `-m x` / `-am "x"` / `--message="x"`，多条 `-m` 全取），无中文时把提醒并入 `additionalContexts`；`-F`、`$(cat …)` 这类命令替换、交互式编辑器、`--amend --no-edit` 解析不到字面量消息 → 不提醒（宁可漏报）。下游返回 `kind:'block'` 时只追加提示，不改 `feedback`/`info`。
- **关键词领域提示**：监听 `agent/pre-step`，先 `await next()`；只在 `kind === 'enter'` 且 `payload.signal.aborted` 为假时处理。取 `payload.messages` 里最后一条 `source.kind === 'user'` 的消息，拼出其中的 `text` 块，按 `data/prompt.json` 的 `hints[].keywords` 做大小写不敏感子串匹配（命中多个只取第一个），命中则往 `decision.messages` 追加一条提示。提示正文原样取自 `prompt.json`，插件里不重复维护文案。
- **去重**：按 Agent（`WeakMap<Agent, Set<MessageId>>`）记已提示过的 `message.id`，一个回合的多个 step 不会重复注入；同一条用户消息只提示一次。

## 运行数据

默认目录：`$DSH_HOME/wakita/`（可用环境变量覆盖）

| 文件 | 内容 | 覆盖变量 |
|---|---|---|
| `audit.log` | 每行一条 JSON：`ts` / `tool` / `summary` / `path` / `command` | `WAKITA_AUDIT_LOG` |
| `audit.log.1` | 超过 5 MB 时轮转出的上一份日志（只保留一份） | `WAKITA_AUDIT_LOG` |
| `protected.json` | `/lock` 追加的保护清单 | `WAKITA_PROTECTED_FILE` |
| 目录本身 | 可用 `WAKITA_STATE_DIR` 整体改位置 | `WAKITA_STATE_DIR` |

写日志失败静默降级（fail-open），不阻塞工具调用。其余错误不静默：规则文件缺失或结构错误会让插件加载失败；规则编译失败、保护清单损坏、状态目录创建失败都会写 `warn` 日志，避免「插件显示已启用但防护不完整」。

## 命令

- `/audit [行数]`：读取 `audit.log` 最近 N 条（默认 50，上限 500）。
- `/lock <文件路径>`：把仓库内相对路径加入保护清单；下一条写入即被拦截。只接受相对路径，拒绝 `..` 与绝对路径；路径按词法折叠后比较（消掉 `.`/`..`，Windows 下大小写不敏感）。符号链接与硬链接不在防护范围。
- 写入保护清单失败时命令返回 `error` 并带原因，不会把 IO 错误伪装成「已存在」。

## 子代理角色

| 工具 | preset | 工具集 | 用途 |
|---|---|---|---|
| `wakita_scout` | `wakita-scout` | 只读（read/glob/grep/pwsh 或 bash/todo_write/skill） | 编码前探索 |
| `wakita_builder` | `wakita-builder` | 读写（read/write/edit/…） | 按 Spec/Plan 实现 + 自验证 |
| `wakita_auditor` | `wakita-auditor` | 只读 | 代码审查，带文件:行号 |
| `wakita_ace` | `wakita-ace` | 只读 | 深水区 Bug 根因分析与最小变更方案 |

- 角色正文来自 `roles/*.md`（从 ZCode 模板生成，工具名已本地化）。
- 子代理继承父会话模型；要固定某角色模型，在 `cordis.patch.yml` 对应工具行加 `agentOptions`。
- 子代理会话延续用 `send_message` + 原子代理名（工具返回 `started subagent <name>`）。
- 「只读」是工具级裁剪，不是硬沙箱：DSH 的沙箱模式按会话解析，preset 层没有 read-only 开关。

## 已知差异 / 限制

1. DSH 没有 hook 进程协议：本插件是 Host 插件，不是 `hooks.json`；不要在 DSH 里装 ZCode 版插件。
2. `apply_patch` 只按补丁头里的文件路径做保护检查，不解析补丁语义。
3. 提交提醒与关键词提示用的自定义 `source.kind` notice 消息在 Web UI 里的呈现已实机确认（临时仓库英文提交后，下一步可见 `⚠️ [wakita 规范] commit message 未检测到中文`）。
4. **关键词提示只对真人 prompt 生效**：只认 `source.kind === 'user'` 的消息；子代理/跨会话消息的 source 是 `agent-message`（实测），不会触发提示——避免子代理之间互相注入领域提示。
5. 本插件只做治理；39 个领域技能（brainstorm / clean-home / mysql-expert 等）由 `wakita-toolkit-for-dsh` 插件提供，需单独安装。
