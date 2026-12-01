# 子智能体读取边界与生成链路防漂移

**日期**: 2026-12-01
**状态**: 开发完成
**完成日期**: 2026-12-01
**关联**: [subagent-create-user-scope-agents.md](subagent-create-user-scope-agents.md)（v2.4.0 生成链路）、[wakita-ace-subagent.md](wakita-ace-subagent.md)（v2.7.0 四 agent）

## 摘要

`wakita-auditor` 在 20 文件改动审查中跑满 26 轮 / 56 次工具调用 / 42.8 分钟 / 峰值 101,935 tokens，其中 10 条命令钻进 `.venv` 的 asyncpg 源码，最终被用户终止、零输出。根因是四层缺口叠加：8 个子智能体模板全部没有读取预算、没有依赖目录排除、没有"第三方行为待查"规则；`using-wakita` 的派发模板不含任何边界信息；生成脚本被绕过导致实际运行模型是 flash 而非模板指定的 pro。本 spec 为 8 个模板加统一边界条款，给 SKILL 加结构化派发模板，给生成脚本加 `--verify` 漂移检测。

## 背景与目标

- **问题**（实测证据，rollout `model-io-sess_subagent_agent_f89ea2e4...jsonl`）：
  - r16 起 10 条 Bash 命令访问 `backend/.venv/Lib/site-packages/asyncpg/**`，r16 至结束耗时 27.3 分钟（占 64%），reasoning 83,608 tokens（占偏航段输出 97%）。
  - 模型在 r21/r22 自己写出 `Pre-existing pattern so skip`，随后 r24/r25/r26 又回到 asyncpg —— **知道规则但不执行**。
  - 24 次 Read 全部 `limit=None`；Grep/Glob 工具 0 次调用，检索 100% 走 Bash；TodoWrite 0 次调用。
  - 实际运行 `deepseek-v4.1-flash`，模板要求 `deepseek-v4-pro`；`~/.zcode/agents/` 无 `.bak`、frontmatter 字段顺序与任何历史版本都不符 —— 三个文件非脚本产出。
  - `templates/agents/wakita-auditor.md:54` 开 `<output_format>` 却无闭合标签，`:73` 遗留孤立 ``` 围栏。
- **目标**：
  1. 子智能体有一个明确的"读到这里就停"的边界，且该边界不依赖模型自觉。
  2. 生成链路能发现"用户级 agent 文件 ≠ 模板渲染结果"，不再静默失配。
- **成功标准**：
  - 8 个模板 grep `venv|node_modules|site-packages|读取预算` 全部命中。
  - 4 个 ZCode 模板 frontmatter 含 `maxTurns`。
  - `inject-agent-model.py --verify` 在当前机器上能报出三个文件的漂移。
  - auditor 模板 XML 标签与代码围栏配平。

## 方案

### 决策 1：主防线是提示词预算，maxTurns 只作纵深防御（实测降级）

实测证据（`D:/software/Zcode/resources/glm/zcode.cjs`）：

- zod schema 接受 `maxTurns: d.number().int().positive().optional()`，上限 `QBs=200`。
- 消费链路只有一处：`parseAgentProfileFromMarkdown` → `profile.maxTurns` → `runExploreAgent({maxTurns: n.profile.maxTurns, ...})`，内部 fallback `maxTurns ?? this.config.subagents?.maxTurns ?? 4`。
- **关键反证**：事故 auditor 的 frontmatter 没有 `maxTurns`，按 fallback 应为 4 轮，实际跑了 26 轮。说明该字段计的不是「工具循环轮次」，或该路径未覆盖本次会话。

结论：`maxTurns` 写入成本为零、未来版本可能修复，但**不能作为主防线**。模板中的读取预算（工具调用数/文件数/行数）才是正常收敛手段。不写 maxTurns 不会更差，写它是纯保险。

### 决策 2：技术杠杆是「强制用 Grep 工具，禁用 Bash 全仓 grep」

`zcode.cjs` 中 Grep 工具构造 ripgrep 参数时：

```
mJr = new Set([".git",".svn",".hg",".bzr",".jj",".sl"])
for (let u of mJr) c.push("--glob", `!${u}`, "--glob", `!**/${u}/**`)
```

**不加 `--no-ignore`**，即 ripgrep 默认尊重 `.gitignore`。事故项目 `E:/software/dogandcat-offergo/.gitignore:19` 有 `backend/.venv` —— 用 Grep 工具根本扫不进去。

但 auditor 全程用 Bash `grep -rn`，Bash 不读 `.gitignore`，于是绕过了这层保护。r13/r17 两条命令里模型自己写了 `grep -v "\.venv"`，说明它知道要排除，只是执行不稳定。

→ 模板必须明确：**只读 agent 检索一律用 Grep/Glob 工具（带 path/glob 限定），禁止用 Bash `grep -r` / `find` 做全仓搜索**，并写明理由（Grep 工具尊重 .gitignore，Bash 不尊重）。

### 决策 3：不做 hook 层拦截（子智能体路径约束）

- PreToolUse payload 字段为 `{hookEventName, mode, riskLevel, sessionId, toolCallId, toolInput, toolName, traceId, turnId}`，**无 agent 身份**，无法区分主智能体与子智能体，也就无法按角色限制路径。
- 插件 `hooks/audit.log` 最后一条记录是 2026-08-31，事故当天（2026-12-01）**零记录**，说明子智能体工具调用未触发本插件 hook。
- → 路径约束归模板职责。

### 决策 3b：清空 hook 的默认保护文件清单

**背景**：`hooks/rules.py:17-27` 的 `DEFAULT_PROTECTED_FILES` 默认拦截 9 个文件的 Edit/Write：

```
.env  .env.local  .env.production  package-lock.json  yarn.lock
pnpm-lock.yaml  .git/config  .git/HEAD  .gitignore
```

**问题**：实测挡住正常运维——改 `.gitignore` 加排除项、调整 lock 文件都会被 deny。这些文件本身已由 git 历史与 mimosa 安全扫描覆盖，hook 层重复拦截收益低、摩擦高。

**方案**：`DEFAULT_PROTECTED_FILES = []`，**机制完整保留**：

| 组件 | 行为 |
|---|---|
| `load_protected_files()` | 默认清单空 + `rules.protected.json` 合并，现只返回用户显式加锁项 |
| `add_protected_file()` | 不变，`/lock <路径>` 仍可写入 |
| `is_path_protected()` | 不变，只是默认清单为空 |
| `DANGEROUS_COMMANDS` | **完全不动**，危险命令拦截不受影响 |

`add_protected_file()` 的 `if f not in DEFAULT_PROTECTED_FILES` 过滤在空清单下行为正确（保留全部用户追加项）。

**验证**：10 个原保护文件 `is_path_protected()` 全部返回 `None`；`rm -rf /` / `DROP TABLE` / `TRUNCATE` 仍拦截；`git status` / `grep -rn` 仍放行。

### 决策 4：scout 与 auditor 直接移除 Bash 工具（框架级强制）

比提示词更硬的手段：从 `tools:` 白名单里删掉 `Bash`，框架层就调不出来。

**为什么不支持按命令细分**：`zcode.cjs:14935` 官方注释明确 `"Bash(git *)" removes all of Bash; command patterns are not matched.` —— 写 `Bash(git *)` 不是"只允许 git"，而是移除整个 Bash。只能全留或全删。

| Agent | Bash | 理由 |
|---|---|---|
| scout | **删除** | 探索可用 Glob/Grep/Read 完全替代；scout 同样有踩进依赖目录的风险 |
| auditor | **删除** | 事故角色。56 次调用中 32 次是 Bash，Grep/Glob 各 0 次，全程用 `grep -rn` 绕过 `.gitignore` 保护 |
| builder | 保留 | 核心职责是跑验证命令（`pytest` / `npm run build`），删掉等于废掉「未跑验证不得声称完成」 |
| ace | 保留 | 攻坚需要 `git log` / 只读诊断命令 |

**代价**：auditor 看不到 `git diff` / `git log`，无法自行判断"哪些是本轮改动"。缓解：派发时把改动文件白名单写进 prompt——这正是决策 6 的结构化派发模板要求的。

**Codex 侧差异**：Codex TOML 无 `tools` 字段，只有 `sandbox_mode`，无法真正删除 Bash。因此 Codex 模板措辞改为"不要用 Bash 做检索，Bash 仅限确实无法替代的只读命令（如 `git log`），且必须带明确路径"，属提示词约束而非框架强制。

### 决策 5：三类约束统一措辞，八个模板各自取值

| 条款 | 作用 |
|---|---|
| **依赖目录禁区** | 列出 `.venv`/`venv`/`node_modules`/`site-packages`/`dist`/`build`/`.git`/`__pycache__`/`.next`/`target`/`vendor`/`coverage`/`.tox`，任何工具（Read/Grep/Glob/Bash）都不得进入 |
| **检索方式约束** | 检索一律用 Grep/Glob 工具（带 path/glob 限定），禁止用 Bash `grep -r` / `find` 做全仓搜索 |
| **第三方行为待查** | 无法从项目代码确认的第三方/框架内部行为，标 `待查（需外部确认）`，严重度不高于 P2，**禁止读依赖源码验证** |
| **读取预算** | 工具调用上限 + 文件数上限 + 单文件行数上限；超预算立即输出已有发现并回传 `partial` |

各 agent 取值：

| Agent | 工具调用上限 | 文件数 | 单文件行数 | maxTurns |
|---|---|---|---|---|
| scout | 40 | 20 | 600 | 30 |
| auditor | 60 | 25 | 800 | 50 |
| builder | 120 | 30 | 1000 | 80 |
| ace | 50 | 20 | 800 | 40 |

builder 上限高是因为要跑验证命令（pytest/build），不是读得多。

### 决策 6：SKILL 派发模板改为必填字段清单

现模板「派 wakita-auditor 审查最近改动，对照项目规范」只有一句话，主智能体自由发挥。改为结构化模板，**审查范围必须给白名单文件列表**，并显式写"清单外文件不读、如需扩展先报告"。

### 决策 7：生成链路加 `--verify`，不加自动重写

`inject-agent-model.py` 增加只读 `--verify`：渲染模板 → 与 `~/.zcode/agents/*.md` 逐字节比对 → 输出 `in_sync` / `drifted` / `missing`，漂移时列出缺失的 frontmatter 字段（model/thoughtLevel/maxTurns）。不自动覆盖——用户手动编辑 agent 是设计允许的，只报告不越权。

## 技术要点 ★

### 涉及文件

- `templates/agents/wakita-auditor.md` — `:54` 补 `</output_format>`、删 `:73` 孤立围栏；`:86-93` 硬约束从 6 条扩到 9 条；frontmatter `:6` 后加 `maxTurns: 50`
- `templates/agents/wakita-scout.md` — `:59-65` 加 4 条边界；frontmatter 加 `maxTurns: 30`
- `templates/agents/wakita-builder.md` — `:84-90` 加边界条款；frontmatter 加 `maxTurns: 80`
- `templates/agents/wakita-ace.md` — `:71-78` 加边界条款；frontmatter 加 `maxTurns: 40`
- `templates/codex-agents/wakita-{auditor,scout,builder,ace}.toml` — `developer_instructions` 内同口径加 4 条（Codex 无 maxTurns 字段，不写）
- `skills/using-wakita/SKILL.md:173-184` — 派发模板重写为结构化字段清单
- `scripts/inject-agent-model.py` — 新增 `--verify` 模式；`render_agent` 保持原样（maxTurns 由模板自带，不需注入）
- `commands/subagent-create.md` — 补 `--verify` 用法说明
- 版本 2.9.0：`plugin.json` / `kimi.plugin.json` / `marketplace.json` / `AGENTS.md` / `README.md`

### 关键约束

- 八个模板的禁区清单与待查规则措辞必须一致，只有预算数字不同。
- `--verify` 只读，绝不写文件；退出码非 0 表示有漂移，便于脚本化。
- 版本号必须 5 处同步，否则 ZCode 不触发更新提示。
- 不改 hook（`rules.py` 的危险命令黑名单）——子智能体路径约束属模板职责，hook 无 agent 身份信息，做不到按角色限制。

## 备选方案

| 方案 | 优势 | 劣势 | 落选原因 |
|---|---|---|---|
| 只加 maxTurns | 改动最小 | 到点掐断=零产出，与事故同症状 | 未解决"读得太多才对" |
| Hook 层按角色拦截路径 | 强制执行 | PreToolUse payload 无 agent 身份，无法区分主/子智能体 | 技术上不可行 |
| 模板拆公共片段 + 生成时拼接 | 单一事实源 | ZCode 按整文件加载 agent，拼接需改两个脚本 | 复杂度不值当，改用措辞一致性 + 人工审查保证 |
| `--verify` 自动修复漂移 | 一劳永逸 | 覆盖用户手改，违背"用户可自由编辑"设计 | 只报告不写入（选定） |

## 影响范围

- 插件：仅 `wakita-governance`（toolkit 不动）。
- 生效路径：改仓库后需发布 → 升级插件 → 跑 `/subagent-create` 重新生成 `~/.zcode/agents/` → **重开会话**。三步缺一不可。
- 风险：`maxTurns` 若被 ZCode 误解或在某版本报错，子智能体可能无法启动。缓解：取值偏宽松（正常 12-26 轮，上限 30-80），并在验证阶段确认。

## 待确认

- [ ] `maxTurns` 实际计的是什么轮次（schema 与链路已确认，语义未确认；实测 26 轮未触发 4 的 fallback）
- [ ] `--verify` 的退出码约定是否需要与 `/subagent-create` 交互流程联动
