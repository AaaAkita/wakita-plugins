# DSH 适配方案（分析稿）

> 目标：回答「wakita-plugins 这套 ZCode/Codex 插件，如何适配 DeepSeek Harness（DSH）」。
> 本文基于 **本机实测** 的 DSH `0.2.3-alpha.2`（Desktop / profile=desktop）与拉取到 `c90b726` 的仓库现状，
> 给出能力映射、目标架构、落地骨架、分阶段路线与验证清单。
> 本文只做分析与设计，**未修改 profile、未安装任何 bundle**。

## 结论摘要

一句话：**40 个 skill 可以近乎直接复用（文件级迁移）；治理层（hooks / 命令 / 子智能体 / 模型注入脚本）在 DSH 下没有插件协议级等价物，必须重写为 DSH 的 Host 插件 + agent preset**。`hooks.json` 不能直接生效——本机 DSH 安装**未包含** Claude Code hooks 桥接包。

| 能力 | ZCode 载体 | DSH 等价载体 | 结论 |
|------|-----------|-------------|------|
| 39 个领域 skill + `using-wakita` | `skills/*/SKILL.md` | `ctx.skills.register()` / skill 根目录 | ✅ 可直接复用，需微调 frontmatter 与正文环境词 |
| 危险操作拦截（PreToolUse） | `hooks/wakita-pretooluse.py` + `hooks/rules.py` | `ctx.tools.guard()` 或 `tools/pre-execute` 事件 | ⚠️ 需重写为 Host 插件（规则可移植/可复用） |
| 写操作留痕（PostToolUse） | `hooks/audit.py` → `audit.log` | `tools/result` 事件 → `$DSH_HOME/wakita/audit.log` | ⚠️ 需重写为 Host 插件 |
| git commit 中文提醒 | PostToolUse 的 `systemMessage` | `tools/post-execute` 追加提示（DSH 无 systemMessage） | ⚠️ 需改写，行为可保留但载体不同 |
| 工作规范注入（UserPromptSubmit） | 每次 prompt 注入 9 条规范 | `ctx.systemPrompt.section()` 常驻 + `agent/pre-step` 关键词提示 | ⚠️ 需重写；DSH 方案更省 token |
| `/audit`、`/lock` | `commands/*.md`（斜杠命令） | `ctx.commands.register()`（Host 插件注册） | ⚠️ 需重写为代码命令 |
| `/subagent-create` | 生成 `~/.zcode/agents/` | 不需要：随包声明 agent preset；模型走 profile patch / 子代理设置 | ❌ 删除，改为 preset |
| 4 个角色 agent（scout/builder/auditor/ace） | `templates/agents/*.md` + `model`/`thoughtLevel` | `@deepseek-ai/dsh-agent-preset` + `@deepseek-ai/dsh-tool-subagent` | ⚠️ 需重写为 preset 声明 |
| `inject-agent-model.py` | 渲染 model 进用户级 agent | 不需要（模型由 profile patch / 子代理路由设置决定） | ❌ 不迁移 |
| Codex TOML/prompts | `templates/codex-*` | 与 DSH 无关 | ➖ 保留现状，不迁移 |
| 安装/版本/市场 | `marketplace.json` + `plugin.json` + cachebuster | `package.json` 的 `dsh.bundle.patch` + `engines.dsh`，Plugin Manager 安装 | ⚠️ 需新建 bundle 元数据 |

## 一、实测环境事实（适配的前提）

| 事实 | 值 | 来源 |
|------|-----|------|
| DSH 版本 | `0.2.3-alpha.2`（实测基线；`engines.dsh` 现声明 `>=0.2.3-alpha.2`，0.2.2 及以前不支持） | `cordis_inspect` Host `Runtime.getVersion` |
| profile | `desktop`（`DSH_HOME=C:\Users\Administrator\.dsh`） | 环境变量 `DSH_PROFILE` / `DSH_HOME` |
| 当前默认 agent preset | `standard`（`agent-preset-registry.default`） | profile `cordis.patch.yml:113-117` |
| 当前权限预设 | `danger-full-access` / approval `never`（拦截必须自带硬保证） | profile `cordis.patch.yml:13-26` |
| 已挂载关键行 | `skill`、`tool-skill`、`commands`、`ui-commands`、`subagent`+`spawn`/`fork`+`tool-subagent`、`agent-preset-registry`、`preset-standard` | `plugin_manager list_bundles`（`dsh-base` / `dsh-web-app`） |
| skill 根目录现状 | `~/.dsh/skills`、`<repo>/.dsh/skills`、`<repo>/.agents/skills` **均不存在** | 本机路径探测 |
| Claude Code hooks 桥接 | **未安装**：`@deepseek-ai/dsh-hooks-claude-code`、`dsh-experimental-claude-code-mods` 在安装包内无对应 package 目录 | ASAR 感知的 `readdirSync` 过滤 `claude|hook` 为空；包目录读取失败 |
| hooks 桥接的官方状态 | 仅存在于包目录清单（experimental），`plugin_manager` 中 `dsh-subagent-claude-code` 亦显示 `missing` | `references/packages.md:233,254`；`list_bundles` |

**直接推论**：不能指望「把 `hooks.json` 塞进 DSH 就生效」。治理层必须以 DSH 的 Host 插件形态重写；如果将来 DSH 发行版带上 `dsh-hooks-claude-code`，那也只能作为**过渡兼容层**（experimental，工具名/事件映射仍需验证）。

DSH 中与 wakita 能力一一对应、且已实测存在的扩展点：

| wakita 能力 | DSH 扩展点（实测签名） |
|-------------|------------------------|
| PreToolUse 拦截 | `ctx.tools.guard(exec => string \| ToolGuardDenial \| undefined)`：同步、单调、"最后一道"拒绝（在审批之后检查）；或 `'tools/pre-execute'` waterfall（可异步，允许 deny/ask） |
| PostToolUse 留痕 | `'tools/result'`（emit，拿到 `exec` + 最终 `result`，只读观察） |
| PostToolUse 内容修订 | `'tools/post-execute'` waterfall（accept / replace / enrich / block） |
| UserPromptSubmit 规范 | `ctx.systemPrompt.section({name, order, text})`；prompt 级动态提示用 `'agent/pre-step'` waterfall |
| 斜杠命令 | `ctx.commands.register({name, description, input, handler})` |
| skill 目录 | `ctx.skills.register(...)`（Host 插件内注册）/ `ctx.skills.registerProvider(...)` / `@deepseek-ai/dsh-skill-filesystem` 扫盘 |
| 子智能体 | `@deepseek-ai/dsh-agent-preset`（声明 preset）+ `@deepseek-ai/dsh-tool-subagent`（`provider`/`toolName`/`agentPreset`/`allowedAgentPresets`/`agentOptions`） |
| AGENTS.md 注入 | `@deepseek-ai/dsh-agent-instructions`（项目 `AGENTS.md`/`CLAUDE.md` 自动加载；标准 preset 已挂） |
| 只读工具裁剪 | `@deepseek-ai/dsh-tool-fs` 的 `read/write/edit/applyPatch` 开关；或 `ctx.tools.restrict({deny})` |
| 插件安装/启停 | `plugin_manager`（`install_bundle` / `set_plugin` / `list_bundles`）；本地目录安装为 link |

## 二、总体适配架构

在仓库内新增 `dsh/` 目录，与既有 `.claude-plugin/`、Codex 方案并存，互不覆盖：

```
wakita-plugins/
├── .claude-plugin/marketplace.json        # ZCode 保持不动
├── plugins/wakita-governance/             # ZCode/Codex 保持不动
├── plugins/wakita-toolkit/                # ZCode/Codex 保持不动
├── dsh/                                   # 新增：DSH 双 bundle
│   ├── wakita-governance-dsh/
│   │   ├── package.json                   # dsh.bundle.patch + engines.dsh + exports(locale/icon)
│   │   ├── cordis.patch.yml               # Host 插件行 + 4 个角色 preset 行 + 4 个委派工具行
│   │   ├── index.js                       # apply(): guard / 审计 / 规范 / 命令
│   │   ├── rules.mjs | rules.json         # 危险命令/保护清单（与 rules.py 单一事实源）
│   │   ├── state.mjs                      # $DSH_HOME/wakita/{audit.log,protected.json} 读写
│   │   ├── locale/{en,zh}.json            # 插件页标题/描述/detail
│   │   ├── docs/DETAIL.md                 # 插件详情页
│   │   └── svg/icon.svg
│   └── wakita-toolkit-dsh/
│       ├── package.json
│       ├── cordis.patch.yml
│       ├── index.js                       # apply(): ctx.skills.register() × 40
│       ├── skills/                        # 从 plugins/wakita-toolkit/skills 同步（构建期）
│       ├── locale/{en,zh}.json
│       ├── docs/DETAIL.md
│       └── icon.svg
└── scripts/sync-dsh-skills.mjs            # 可选：把 toolkit skills 同步进 DSH bundle
```

设计要点：

1. **为什么拆两个 bundle**：与现有「双插件架构」对齐，可独立安装/启停；toolkit 只注册 skill，governance 只提供管控与角色 preset。
2. **为什么 toolkit 用 `ctx.skills.register()` 而不是 `customSkillDirs`**：
   - `register()` 的接口是 `register(skill: SkillRegistration)`，可带 `content`、`whenToUse`、`invocation`、`resourceBase`；技能随插件启停、随包版本一致，路径用 `import.meta.url` 自解析，不依赖绝对路径。
   - `customSkillDirs` 方案（preset 的 `skill-filesystem` 行）也能用，但需要在 YAML 里用 `!!js` 解析自身包路径，且必须覆盖 preset 的完整 config，升级易碎 —— 只适合「用户自己往 `~/.dsh/skills` 放技能」的零代码场景（见 §4.7）。
3. **为什么角色 preset + 委派工具都放 governance bundle 的 patch**：`dsh-tool-subagent` 是「一个实例 = 一个 provider + 一个工具名」，可在 Host 层插入 4 行，分别钉死 `agentPreset`，从而**无需修改或整体覆盖 `preset-standard`**（后者要求重述 139 行 config，DSH 升级即碎）。代价是工具目录里多 4 个工具条目。
4. **运行数据放 `$DSH_HOME/wakita/`**，不放包目录：ZCode/Codex 下曾出现「运行时写入插件缓存副本、升级后丢失」的坑（见 `docs/codex-子智能体方案.md:28-36,113`），DSH 不应重蹈。

## 三、逐项映射与实现骨架

### 3.1 危险操作拦截（PreToolUse）

**现状**：`hooks/wakita-pretooluse.py:52-63` 检查 `Bash` 的 `command` 与 `Edit/Write/MultiEdit` 的 `file_path`；规则在 `hooks/rules.py:31-54`（14 条黑名单正则）与 `hooks/rules.py:17-27`（默认保护文件）。命中输出 `permissionDecision: "deny"`。

**DSH 映射**：

| ZCode | DSH（Windows 实测） |
|-------|-------------------|
| `Bash` 工具 | `pwsh`（标准 preset 在 Windows 下 `tool-bash` 被 disabled，`standard.patch.yml:21-26`）；POSIX 下为 `bash` |
| `Edit` / `Write` / `MultiEdit` | `edit` / `write`（无 MultiEdit；`apply_patch` 在标准 preset 默认关闭） |
| 参数 `command` / `file_path` | 同名 snake_case：`command` / `file_path`（`dsh-tool-fs` README:48-54 明确「Field names are snake_case to match Claude Code」） |
| 阻断载体 | `permissionDecision` → `ctx.tools.guard()` 返回 reason；或 `tools/pre-execute` 返回 deny |

**两种实现路线**：

- **路线 A（推荐，Pure JS）**：把 `rules.py` 的黑名单与保护清单抽成 JSON（`rules.json`），Host 插件在 `apply()` 里 `ctx.tools.guard()` 同步匹配。优点：零子进程、零延迟依赖、guard 在审批后仍必达；缺点：规则需要双份维护 → 用「`rules.json` 为单一事实源 + Python hooks 读取同一 JSON」消除。
- **路线 B（Phase 1 过渡，复用 Python）**：`'tools/pre-execute'` 监听器把 `exec.name`/`exec.arguments` 翻译成 Claude Code hook 输入，spawn 现有 `wakita-pretooluse.py`，解析 stdout 的 `permissionDecision`。优点：零规则重写、与 ZCode/Codex 完全同源；缺点：每次工具调用 50–150ms、依赖本机 Python、guard 不可用（异步），且 Python 脚本里的工具名映射需要适配层。

**关键语义**：DSH 的 guard 在 pre-execute 策略与审批**之后**检查（`checkGuards` 描述），因此即使 profile 是 `danger-full-access` + `never`，guard 仍然拦得住 —— 这正是 wakita 想要的硬保证，且与 DSH 权限预设不冲突（权限预设管沙箱/审批，wakita 管黑名单）。

骨架（路线 A）：

```js
// dsh/wakita-governance-dsh/index.js（节选）
import { readFileSync } from 'node:fs'
import { rules, protectedFiles } from './rules.mjs'

export const inject = ['tools']
export const Config = { /* auditLogPath, protectedPath, enableNorms, extraProtectedFiles */ }

export function apply(ctx, config) {
  const state = createWakitaState(config)   // 读/写 $DSH_HOME/wakita/，带内存缓存 + 文件监听

  ctx.effect(() => ctx.tools.guard((exec) => {
    const args = exec.arguments ?? {}
    if (exec.name === 'pwsh' || exec.name === 'bash') {
      const hit = matchDangerousCommand(String(args.command ?? ''))
      if (hit) return { reason: `🛑 [wakita 拦截] ${hit}`, info: { name: 'WAKITA', code: 'DANGEROUS_COMMAND' } }
    }
    if (exec.name === 'write' || exec.name === 'edit') {
      const hit = state.isProtectedPath(String(args.file_path ?? ''))
      if (hit) return { reason: `该文件受 wakita-governance 保护，禁止修改：${hit}` }
    }
    return undefined
  }))
}
```

> 注意：`guard` 是同步的，读受保护清单必须走内存缓存；`/lock` 更新时同步刷新缓存。

### 3.2 审计留痕（PostToolUse）

**现状**：`hooks/wakita-posttooluse.py:84-96` 对 `Edit/Write/MultiEdit/Bash` 调 `append_audit`；日志路径固定在 `hooks/audit.log`（`hooks/audit.py:13-16`），字段 `ts/tool/summary/path/command`（`hooks/audit.py:27-40`）。

**DSH 映射**：监听 `'tools/result'`（emit，拿到最终结果），从 `exec.name`/`exec.arguments` 提取并异步 append JSONL 到 `$DSH_HOME/wakita/audit.log`。

```js
ctx.on('tools/result', (exec) => {
  const args = exec.arguments ?? {}
  const summary = exec.name === 'pwsh' || exec.name === 'bash'
    ? (String(args.command ?? '').includes('git commit') ? 'git-commit'
       : /^(rm|mv|cp|mkdir|touch)\s/.test(String(args.command ?? '')) ? 'fs-write' : '')
    : ''
  state.appendAudit({ ts: new Date().toISOString(), tool: exec.name, summary, ...pickPaths(exec) })
})
```

要点：

- 必须 **fail-open**：写日志失败静默降级，绝不阻塞工具结果（沿用原 hook 原则）。
- 用队列 + 批量 flush，避免每次工具调用同步 I/O 拖慢回合。
- **冗余性说明**：DSH 的 session log 本身已逐条记录 `tool/call` + `tool/result`（`SessionEventMap`），`audit.log` 是跨会话聚合投影。保留是为了 `/audit` 语义不变、以及不依赖会话日志读取权限；如需减负，可把 `audit.log` 做成可关闭（`Config.auditEnabled`）。

### 3.3 git commit 中文提醒

**现状**：`hooks/wakita-posttooluse.py:45-64` 解析 `git commit -m` 消息、无中文则输出 `systemMessage`（不阻断）。

**DSH 映射**：DSH 没有 `systemMessage` 通道。等价物是 `'tools/post-execute'` waterfall 的 enrich 能力——把提醒追加到该次工具结果的 `content` 里（模型能在下一步看到）。备选：`agent.inject()` 一条 developer 提示（成本更高、会进日志）。

> 实施前置：`PostToolDecision` 的精确字段（accept/replace/enrich/block 的具体形状）需读 `@deepseek-ai/dsh-tools` 源码确认；本分析只确认了事件签名语义，未逐字段验证。这是 Phase 0 的第一件事。

### 3.4 工作规范注入（UserPromptSubmit）

**现状**：`hooks/wakita-userpromptsubmit.py:21-31` 的 9 条规范 + `:34-74` 的关键词触发提示（打包 / clean-home），**每次提交 prompt 都注入**。

**DSH 映射（两段式，比原实现省 token）**：

1. **常驻规范** → `ctx.systemPrompt.section({ name: 'wakita:norms', order: <合适槽位>, text: NORMS })`。系统提示只在会话开始时组装一次，不会每次 prompt 重复支付 9 条规范的 token。
2. **关键词提示** → `'agent/pre-step'` waterfall：读 `payload.messages` 里最后一条 user 文本，命中打包/clean-home 关键词就把提示拼进本次消息（注意 spread 原 decision，保留 `startsRequestSeries` 等字段）。

```js
ctx.systemPrompt.section({ name: 'wakita:prompt:norms', order: 500, text: NORMS })
ctx.on('agent/pre-step', async (payload, next) => {
  const decision = await next()
  const last = payload.messages.at(-1)
  const hint = detectContextHint(last?.content)
  if (!hint) return decision
  return { ...decision, messages: [...decision.messages, developerMessage(hint)] }
})
```

> 若不想承担 `agent/pre-step` 的复杂度，Phase 1 可以只做常驻 section，关键词提示留到 Phase 3。

### 3.5 命令（/audit、/lock）

**现状**：`commands/audit.md`、`commands/lock.md` 是 ZCode 提示词式命令，内部用 `${CLAUDE_PLUGIN_ROOT}` 拼 Python 调用；`/subagent-create` 走 `scripts/inject-agent-model.py`。

**DSH 映射**：`@deepseek-ai/dsh-commands` 已挂载，Host 插件用 `ctx.commands.register()` 注册真命令（handler 直接在 Host 进程跑，不产生模型消息）：

```js
ctx.commands.register({
  name: 'audit',
  description: '查看最近的 wakita 审计日志',
  input: { hint: '[行数]' },
  handler: ({ agent, rawInput }) => {
    const n = clamp(parseInt(rawInput, 10) || 50, 1, 500)
    const lines = state.readAudit(n)
    return lines.length
      ? { kind: 'success', text: lines.join('\n') }
      : { kind: 'success', text: '暂无审计记录' }
  },
})

ctx.commands.register({
  name: 'lock',
  description: '临时把文件加入 wakita 保护清单',
  input: { hint: '<文件路径>' },
  handler: ({ rawInput }) => {
    const added = state.addProtectedFile(rawInput.trim())   // 相对路径校验，拒绝 .. 与绝对路径
    return { kind: 'success', text: added ? `已加锁：${rawInput.trim()}` : '该文件已在保护清单中' }
  },
})
```

- `/subagent-create` **删除**：4 个角色 preset 随 bundle 安装即存在；模型/思考强度改由 profile patch 的 `agentOptions` 或 DSH 的 Subagent 设置页控制，不需要生成用户级文件。
- 命令名建议 `audit`/`lock`（与 DSH 内置 `/plan`、`/permission`、`/compact` 不冲突）；如需绝对避让，可改 `wakita-audit`/`wakita-lock`。
- 命令名与 UI 走 `commands/change` → `ui-commands` 自动刷新，无需重启。

### 3.6 子智能体（4 个角色）

**现状**：`templates/agents/wakita-*.md` 是 ZCode frontmatter（`model`/`thoughtLevel`/`injectAgentsMd` + 工具白名单），首次使用要跑 `/subagent-create` 写入 `~/.zcode/agents/`；角色正文含统一「结果回传协议」（如 `templates/agents/wakita-scout.md:74-91`）。

**DSH 映射**：

1. **四个 preset**（id 必须小写字母/数字/连字符）：`wakita-scout`、`wakita-builder`、`wakita-auditor`、`wakita-ace`，由 `@deepseek-ai/dsh-agent-preset` 声明（字段：`id`/`plugins`/`name`/`description`/`order`）。
2. **preset 内部组成**（以 scout 为例）：

```yaml
- id: preset-wakita-scout
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: wakita-scout
    name: Wakita Scout
    description: 只读代码库探索，输出带文件:行号的探索报告
    plugins:
      - id: persona
        name: '@deepseek-ai/dsh-persona'
        config:
          prefix: |
            <templates/agents/wakita-scout.md 的角色正文，去掉 ZCode frontmatter>
      - id: agent-instructions
        name: '@deepseek-ai/dsh-agent-instructions'
        config:
          maxBytes: 65536
      - id: tool-fs
        name: '@deepseek-ai/dsh-tool-fs'
        config:
          write: false        # 只读：不注册 write
          edit: false         # 只读：不注册 edit
          applyPatch: false
      - id: tool-fs-search
        name: '@deepseek-ai/dsh-tool-fs-search'
      - id: tool-pwsh
        name: '@deepseek-ai/dsh-tool-pwsh'
        disabled: !!js process.platform !== 'win32'
      - id: tool-bash
        name: '@deepseek-ai/dsh-tool-bash'
        disabled: !!js process.platform === 'win32'
      - id: tool-todo
        name: '@deepseek-ai/dsh-tool-todo'
      - id: tool-skill
        name: '@deepseek-ai/dsh-tool-skill'
      - id: compaction
        name: cordis:group
        group: true
        isolate: { compaction: true }
        config:
          - id: compaction-basic
            name: '@deepseek-ai/dsh-compaction-basic'
          - id: command-compact
            name: '@deepseek-ai/dsh-command-compact'
```

   要点：
   - **只读是工具级裁剪，不是硬沙箱**：`dsh-tool-fs` 的 `write/edit/applyPatch` 开关可以精确关掉写工具（`dsh-tool-fs` README:56-70），但 `pwsh`/`bash` 仍可写文件 —— 与 ZCode 现状一致（ZCode 也只靠工具白名单 + 角色约束）。DSH 沙箱模式是**按会话**解析的（`dsh-sandbox-policy` README:61-67），preset 里没有 read-only 开关；如需硬只读，只能要求用户在该子会话用只读权限预设（当前委派工具不支持按子会话切预设）或自研工具代理（成本高）。
   - `injectAgentsMd` 的等价物是 `@deepseek-ai/dsh-agent-instructions`；子 preset 是独立 composition，**不会继承** standard preset 的该行，必须显式挂。
   - 角色正文建议由构建脚本从 `templates/agents/*.md` 生成到 `cordis.patch.yml`（单一事实源），或把正文放 `presets/*.yml` 后由安装脚本合并。
   - `{{model}}` 等模板变量可在 persona prefix 中使用（DSH persona 是模板）。
3. **委派入口**：4 个 `dsh-tool-subagent` Host 行，各钉一个 preset：

```yaml
- id: tool-subagent-wakita-scout
  name: '@deepseek-ai/dsh-tool-subagent'
  config:
    provider: spawn
    toolName: wakita_scout
    agentPreset: wakita-scout
    maxDepth: 1
    # 可选：agentOptions: { provider: opencode-go, model: deepseek-v4-flash, reasoningEffort: high }
- id: tool-subagent-wakita-builder
  name: '@deepseek-ai/dsh-tool-subagent'
  config: { provider: spawn, toolName: wakita_builder, agentPreset: wakita-builder, maxDepth: 1 }
# auditor / ace 同理
```

   - 模型看到的是 `wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace` 四个工具，**等价于 ZCode 的 `@wakita-*` agent 列表**。
   - 每个工具实例的 `agentOptions` 可把「角色默认模型」钉住（scout=flash、auditor/ace=pro+max 的等价配置）；不写则继承父会话路由。
   - 也可只挂一个工具并用 `allowedAgentPresets` 暴露 `agent_preset` 枚举（模型自选角色），但 4 个独立工具更接近原语义、且允许每角色不同模型。
   - **会话延续**：DSH 子代理有 `send_message`（按子代理名）继续对话，对应 ZCode 的 `SendMessage` + `agentId`；`using-wakita` 的「同阶段复用子会话」规则仍然成立，只需把「记 agentId」改成「记子代理名」（`tool-subagent` README:58-63）。
   - **结果回传协议**原样写入 persona 即可，DSH 不需要额外机制；`partial` 不得报 `success` 的约束靠提示词维持。

> 替代方案（不推荐）：整体覆盖 `preset-standard`，在它的 `delegation` 组里加 `allowedAgentPresets`。因为 Loader 的覆盖语义是「替换完整 config」，必须重述 139 行，DSH 升级后极易漂移。若坚持要让 standard 会话自带角色工具，本方案的 Host 行做法其实已经满足（Host 工具对所有 preset 可见）。

### 3.7 技能迁移（toolkit 39 + governance 1）

**实测兼容性**（40 个 `SKILL.md`）：

| 检查项 | 结果 | 说明 |
|--------|------|------|
| 文件布局 | ✅ `<root>/<name>/SKILL.md` 一层 | 与 `dsh-skill-filesystem` 的发现规则一致（README:36） |
| `name` | ✅ 40/40 kebab-case | DSH 强制 kebab-case |
| `description` | ✅ 40/40 存在 | 部分为 YAML 折叠块（`>`），DSH 可解析 |
| `user-invocable` | 2 个（`clean-home`、`using-wakita`），值 `True` | DSH 接受 YAML 布尔；语义：是否出现在人类命令面 |
| `whenToUse` | **0 个** | DSH 认 `whenToUse`（驼峰） |
| `when_to_use` | **15 个**（下划线） | **会被 DSH 忽略**，需改名或迁移脚本转换 |
| 其他 key | 无 | 无 `allowed-tools`/`model` 等需要转译的字段 |
| 体积 | 40 个共约 242 KB；描述合计约 7.5K 字符 | 正文按需加载；描述进 catalog，成本可接受 |

**三条落地路径**：

- **A. 零代码**：把 skills 复制/软链到 `$DSH_HOME/skills`（全局）或仓库 `.dsh/skills`（项目级）。DSH 的 `skill-filesystem` 自带 watch，新会话即时可见，**无需安装插件**。代价：没有插件页、没有启停开关、版本与仓库脱钩。
- **B. 随包 Host 插件（推荐）**：toolkit bundle 在 `apply()` 里遍历包内 `skills/`，逐个 `ctx.skills.register({ name, description, whenToUse, content, resourceBase: { kind: 'directory', path } })`。优点：随插件安装/启停、路径自解析、可做迁移转换（下划线→驼峰）、版本一致；`resourceBase` 让带有 `scripts/`、`references/` 的技能（如 `plugin-creator`、`docker-expert`）仍可被模型按路径读取。
- **C. 混合**：toolkit 用 `registerProvider` 做懒加载 provider（候选列表轻量、正文按需读文件），适合后续技能继续增长；MVP 用 B 即可。

**正文适配点**（grep 证据，需在迁移脚本里批量替换/补章节）：

| 位置 | 现状 | DSH 改法 |
|------|------|---------|
| `skills/using-wakita/SKILL.md:23,35,135` | `EnterPlanMode` | DSH plan mode（`/plan`、`exit_plan_mode`） |
| `skills/using-wakita/SKILL.md:190-191,238` | `SendMessage` + `agentId` 复用子会话 | `send_message` + 子代理名 |
| `skills/using-wakita/SKILL.md:246-256` | 检测 `~/.zcode/agents/`、跑 `/subagent-create`、Codex 环境段 | 新增「DSH 环境」段：4 个角色随 bundle 安装；`wakita_*` 工具即用 |
| `templates/agents/*.md:8-13` | frontmatter 工具名单（Read/Glob/Grep/Bash/TodoWrite） | 转成 preset 的 `tool-*` 行（§3.6） |
| `plugins/wakita-toolkit/skills/plugin-creator/**` | 整套是 ZCode 插件协议（`marketplace.json`、`zcode plugin add`、cachebuster） | **建议不迁入 DSH**，或改名 `zcode-plugin-creator` 并把 DSH 插件开发指向内置 `dsh-doc` skill |
| 正文里的 `Bash` 表述 | 示例命令偏 POSIX | Windows 下 DSH 用 `pwsh`；示例可保留 bash 语法但注明 |

**catalog 成本**：DSH 把每个 skill 的 `description` 注入模型可见目录（有 cap）；40 个约 7.5K 字符，与 ZCode 现状同量级。若要减负：低频技能加 `disableModelInvocation`，或拆 `wakita-toolkit-core`（高频 10 个）/ `wakita-toolkit-extra` 两个 bundle。

### 3.8 安装、版本与升级

| 项 | ZCode | DSH |
|----|-------|-----|
| 元数据 | `.claude-plugin/plugin.json` + `marketplace.json` | `package.json`：`name`/`version`/`private`/`type: module`/`exports`/`dsh.bundle.patch`；`engines.dsh` 锁版本 |
| 安装 | `/plugin install`、`zcode plugin add` | Plugin Manager「Add plugin」选本地目录，或 `plugin_manager install_bundle`（本地目录为 link） |
| 期望版本声明 | 无 | `"engines": { "dsh": ">=0.2.3-alpha.2" }`（0.2.3 起全部放行，含 0.3.x；0.2.2 及以前拒绝） |
| 更新检测 | marketplace description 版本比对 | 无 marketplace 自动检测；重装/更新 bundle，或在插件页操作（实验性 plugin market index 可后续接入） |
| 缓存破坏 | `+zcode.<cachebuster>` | 不需要；本地目录安装改文件后，`set_plugin enabled:true` 触发重组（HMR） |
| 展示 | `interface.composerIcon`/`logo` | `locale/*.json` 的 `meta.title`/`meta.description`/`meta.detail` + `./icon` 导出；`files` 列全 |

骨架：

```json
{
  "name": "wakita-governance-dsh",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./restrict": "./restrict.mjs",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg",
    "./cordis.patch.yml": "./cordis.patch.yml"
  },
  "engines": { "dsh": ">=0.2.3-alpha.2" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } },
  "files": ["index.js", "restrict.mjs", "rules.json", "cordis.patch.yml", "locale/*.json", "docs", "icon.svg"]
}
```

`cordis.patch.yml`（governance）：

```yaml
- insert:
    - id: wakita-governance-dsh
      name: 'wakita-governance-dsh'
      config: {}
    # 4 个角色 preset + 4 个委派工具行（§3.6）
```

`cordis.patch.yml`（toolkit）：

```yaml
- insert:
    - id: wakita-toolkit-dsh
      name: 'wakita-toolkit-dsh'
      config: {}
```

安装注意：安装 bundle 会执行 Host 代码，需要 Full access 或审批；**不要**手写 profile 的 `package.json`/`cordis.patch.yml` 或自己跑 pnpm —— 交给 `plugin_manager`。

### 3.9 数据与路径

| 数据 | ZCode/Codex 现状 | DSH 建议 |
|------|-----------------|---------|
| 审计日志 | 插件目录 `hooks/audit.log`（Codex 会写进插件缓存副本） | `$DSH_HOME/wakita/audit.log`，`Config.auditLogPath` 可覆盖 |
| 保护清单 | `hooks/rules.protected.json`（同样有缓存副本问题） | `$DSH_HOME/wakita/protected.json`，`Config.protectedPath` 可覆盖 |
| 工作规范/关键词 | Python 字符串 | 抽到 `rules.json` / `norms.md`，Python 与 JS 共用 |
| 编码 | Windows 下 Python 默认 GBK → 显式 UTF-8（`docs/codex-子智能体方案.md:34`） | Host 是 Node，天然 UTF-8；若走 Python 子进程，保留 `reconfigure(encoding='utf-8')` |

## 四、与现有 ZCode/Codex 方案的关系

1. **三个环境并存、互不覆盖**：`.claude-plugin/`（ZCode）与 `plugins/*`（含 Codex 模板）保持原样；DSH 只新增 `dsh/`。
2. **单一事实源**：目前角色正文有两份（ZCode MD / Codex TOML），DSH preset 会成为第三份。建议先抽 `content/roles/*.md`，再由三套构建产物引用；至少让 DSH 的 patch 由脚本从 `templates/agents/*.md` 生成，避免正文漂移。
3. **规则单一事实源**：把 `rules.py` 的黑名单/保护清单抽成 `rules.json`，Python hooks 与 DSH guard 都读它；否则 DSH 侧一改就与 ZCode/Codex 分叉。
4. **AGENTS.md 更新**：新增「DSH 环境」章节（安装、能力、差异）；版本更新规范从「4 处」扩为「5 处」（加 DSH bundle `package.json`）。这些属于实施阶段改动，本稿未改。

## 五、实施路线

| 阶段 | 内容 | 预估 | 验收 |
|------|------|------|------|
| Phase 0 | 读 `@deepseek-ai/dsh-tools` / `dsh-system-prompt` / `dsh-tool-subagent` 源码，确认 `PostToolDecision`、`ToolExecution.arguments`、`CommandDefinition`、`agent/pre-step` 的精确形状；抽 `rules.json`/`norms.md` | 0.5 天 | 契约清单落纸 |
| Phase 1 | governance bundle MVP：guard（危险命令+保护文件）、`tools/result` 审计、`systemPrompt.section` 规范、`/audit`、`/lock`；安装并在新会话验证 | 1–2 天 | 危险命令被拒、audit.log 有新行、两个命令可用 |
| Phase 2 | toolkit bundle：skill 注册（40 个）、frontmatter 迁移（`when_to_use`→`whenToUse`）、正文环境词替换（EnterPlanMode/SendMessage/…） | 1–2 天 | 新会话 skill 目录出现 40 个；`clean-home` 可加载 |
| Phase 3 | preset bundle：4 个角色 preset + 4 个委派工具；`using-wakita` 增加 DSH 段；端到端跑一次 scout→builder→auditor | 2–3 天 | `wakita_scout` 等工具可调遣、只读角色无 write/edit |
| Phase 4 | 文档（README/AGENTS/本方案定稿）、可选安装脚本、回归检查清单 | 0.5 天 | 别人按文档能装通 |

## 六、风险与未验证项

| # | 风险/未验证 | 影响 | 缓解 |
|---|------------|------|------|
| 1 | `PostToolDecision`/命令 handler 的字段形状仅来自 `cordis_inspect` 签名与文档，未读源码 | Phase 1 返工 | Phase 0 先读源码 |
| 2 | DSH 处于 alpha，API/事件可能变 | bundle 失效 | `engines.dsh` 声明 `>=0.2.3-alpha.2`（0.2.2 及以前拒绝；0.3.0-alpha.1 已实测核心扩展点可用）；升级后重跑验证清单 |
| 3 | 只读角色非硬约束（preset 无沙箱开关） | scout/auditor 理论上可写 | 工具裁剪 + persona 约束；必要时要求该会话用只读权限预设；自研工具代理成本高 |
| 4 | 4 个委派工具常驻工具目录 | 每个会话多 4 个工具 schema 的 token | 可改为单工具 + `allowedAgentPresets`；或按需安装 |
| 5 | 角色 preset 正文需在 patch 里重复（与 templates 双份） | 正文漂移 | 生成脚本 + CI 校验一致 |
| 6 | hooks 桥接包缺失 | 无法低成本复用 Python hooks | 本方案自研；若未来发行版包含 `dsh-hooks-claude-code` 可作为过渡（experimental，需验证工具名映射） |
| 7 | 审计日志与 session log 冗余 | 磁盘/写放大 | `auditEnabled` 开关、批量 flush |
| 8 | Windows 工具名是 `pwsh` 而非 `bash` | 拦截规则漏配 | guard 同时覆盖 `bash`/`pwsh`；规则按工具名配置化 |
| 9 | `plugin-creator` skill 是 ZCode 专属 | 模型可能照它去写 ZCode 插件 | 不迁入 DSH bundle，或改名并在正文标注平台 |

## 七、验证清单（安装后逐条跑）

1. `plugin_manager list_bundles` / `list_plugins`：两个 bundle 行 `enabled`，无 `failed`/`overridden`。
2. 插件页：标题、描述、图标、详情页（中英文 locale）正确。
3. 新会话 `/` 命令面出现 `audit`、`lock`；执行 `audit 20`、`lock src/x.txt` 有正确返回。
4. 危险拦截：让模型尝试 `git push --force origin main`、`DROP TABLE x`、写 `.env` —— 全部被拒且提示带 `[wakita]`。
5. 审计：任意 write/edit/pwsh 后 `$DSH_HOME/wakita/audit.log` 新增一行 JSON。
6. 规范：新会话系统提示含 9 条规范（可用 `dsh --dump-config` 之外的方式核对会话日志里的 system message）；提交含「打包」的 prompt 时能看到打包提示。
7. skill：会话 skill 目录出现 40 个；加载 `clean-home`、`mysql-expert` 正常；`plugin-creator` 不在（若按风险 9 处理）。
8. 角色：`wakita` preset 的 4 个工具出现在工具目录；`wakita_scout` 启动后其会话无 `write`/`edit` 工具；`wakita_auditor` 能产出带文件:行号的问题清单；结果回传协议字段完整。
9. 禁用 bundle 后能力消失、重启后仍生效（配置持久化）。
10. 升级演练：改 bundle 版本重装，`set_plugin enabled:true` 触发重组，能力仍可用。

## 附录：本机证据与参考文件

- DSH 版本/服务/事件：`cordis_inspect` Host `Runtime.getVersion`、`Service.listService`（`tools`/`skills`/`commands`/`subagents`/`systemPrompt`/`sandboxPolicy`）、`Event.listEvents`（`tools/*`、`agent/pre-step`、`system-prompt/*`）。
- 安装包内文档（Desktop ASAR，可用 read 工具直接读）：
  - `@deepseek-ai/dsh-skill-filesystem/README.md`（skill 格式与根目录优先级）
  - `@deepseek-ai/dsh-skill/README.md`（`ctx.skills.register/registerProvider`）
  - `@deepseek-ai/dsh-tool-fs/README.md`（工具开关、snake_case 参数）
  - `@deepseek-ai/dsh-tool-subagent/README.md`（`agentPreset`/`allowedAgentPresets`/`agentOptions`/`maxDepth`）
  - `@deepseek-ai/dsh-agent-preset/README.md`（preset 字段）
  - `@deepseek-ai/dsh-commands/README.md`（`ctx.commands.register`）
  - `@deepseek-ai/dsh-sandbox-policy/README.md`（沙箱按会话解析）
  - `@deepseek-ai/dsh-web-app/presets/standard.patch.yml`（标准 preset 的工具/技能/委派组）
  - `dsh-agent-preset/skills/dsh-doc/references/{plugin-development,host-plugin,packages,dsh-version}.md`
- 仓库侧证据：`hooks/hooks.json`、`hooks/rules.py`、`hooks/wakita-*.py`、`hooks/audit.py`、`commands/*.md`、`templates/agents/*.md`、`skills/using-wakita/SKILL.md`、`.claude-plugin/marketplace.json`、`plugins/*/.claude-plugin/plugin.json`。
- 相关既有方案：`docs/codex-子智能体方案.md`（同样的「协议差异 → 原生等价物」分析范式，可对照阅读）。
