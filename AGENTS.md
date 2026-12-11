# AGENTS.md — wakita-plugins

## 仓库用途

ZCode、Codex 与 DSH 自托管插件仓库，提供 AI 开发工具的行为管控与领域知识注入。

**五插件架构**：三个宿主（ZCode / Codex / DSH）的管控插件分离；ZCode 与 Codex 共用开发工具包，DSH 另有自己的技能包（Host 插件形态不同，不能共用清单），可独立安装、维护和开关。

## 目录结构

```
wakita-plugins/
├── .claude-plugin/marketplace.json   # marketplace 声明（注册 ZCode 侧插件）
├── plugins/
│   ├── wakita-governance/            # ZCode 管控核心（v3.0.0）
│   │   ├── hooks/                    # PreToolUse / PostToolUse / UserPromptSubmit
│   │   ├── templates/agents/         # 子智能体模板（scout/auditor/builder/ace，不注册为插件 agent）
│   │   ├── skills/                   # 1 个 skill：using-wakita
│   │   ├── commands/                 # audit / lock / subagent-create 命令
│   │   └── scripts/                  # inject-agent-model.py（ZCode）
│   ├── wakita-governance-for-codex/  # Codex 管控插件（v1.0.0）
│   ├── wakita-governance-for-dsh/    # DSH 管控插件（v0.2.1，Host 插件 + 角色 preset）
│   ├── wakita-toolkit/               # 开发工具包（v1.10.0，ZCode/Codex 共用）
│   │   └── skills/                   # 39 个领域 skill（见下文）
│   └── wakita-toolkit-for-dsh/       # DSH 技能包（v0.1.1，39 个领域 skill 的 DSH 版）
├── docs/                             # 操作手册
├── scripts/build-market-index.mjs    # 生成 DSH 插件市场索引 index.json
├── index.json                        # DSH 插件市场索引（生成物，随仓库发布）
└── AGENTS.md
```

## 插件一：wakita-governance（ZCode 管控核心，v3.0.0）

提供危险操作拦截、写操作留痕、工作规范注入、子智能体调度与审计命令。

工作流编排：查 spec（docs/specs/）→ 分级 → brainstorm（需求模糊时）→ 写 spec → Plan（EnterPlanMode）→ 调度 scout/builder/auditor（深水区 Bug 升级 ace）→ 标记 spec 完成。

**大模块收尾**：写完后、继续叠加功能前，加载 `clean-home`（清理房间）做结构审查。它是编排 skill，不含审查规则，按步骤加载 `spec-alignment-review` / `robust-architecture` / `project-compliance-check` / `test-quality-principles` / `ai-code-failure-modes` / `code-structure-metrics` / `code-reuse-audit` / `frontend-design-system-audit` 等。UserPromptSubmit hook 会常驻提醒并在命中触发词时加强提示。

**子会话延续**：同一任务/阶段/角色复用已有子智能体会话（ZCode 用 `SendMessage` + 原 `agentId`），不要无理由新开；换阶段、换角色或会话失效才新开。重开会丢失上下文缓存，`wakita-ace` 等贵模型成本尤其高。

### 子智能体（用户级生成，v2.4.0 起）

- `wakita-scout` - 编码前探索现有结构（只读）
- `wakita-auditor` - 代码审查，带文件:行号证据
- `wakita-builder` - 按 Spec/Plan 实现代码 + 自验证
- `wakita-ace` - 高难度攻坚（常规手段失效或严重 Bug 多次复现时做根因定位与最小变更方案设计，只读）

插件**不直接分发** agent（`templates/agents/` 只是模板，不在 ZCode 插件 agent 发现路径上）。首次使用运行 `/subagent-create`，把四个 agent 渲染写入用户级目录 `~/.zcode/agents/`（含 `model:` + `thoughtLevel:` + `injectAgentsMd:`），重开会话后可调遣；用户可自由编辑这些文件。

四个 agent 统一采用「结果回传协议」（`<result_protocol>` 章节），向主智能体回传状态/产出物/验证结果/关键决策/依赖与风险/下一步建议，`partial` 不得谎报为 `success`。

### 内置 skill（1 个）

| Skill | 用途 |
|-------|------|
| `using-wakita` | 任务分级与子智能体调度规范 |

### 内置命令

- `/audit [行数]` - 查看最近审计日志
- `/lock <文件路径>` - 临时加锁保护文件
- `/subagent-create` - 交互式生成/切换四个用户级子智能体（读 config.json 列出可用项供用户选，写入 `~/.zcode/agents/`，注入后提示需重开会话生效）。首次运行即初始化生成；后续运行切换 model / thoughtLevel。支持直连模式 `/subagent-create <provider> <model>`。交互式默认只列出「可用」的 provider（`enabled: true` **且** API Key 非空），已启用但未填 Key 的内置 provider（如 GLM 官方、Z.ai）自动排除；直连模式不受此限。详见 `commands/subagent-create.md`。


### 安装后配置脚本

- `scripts/inject-agent-model.py` - 把 `templates/agents/` 模板渲染（注入 `model:` / `thoughtLevel:`）后写入 `~/.zcode/agents/`。ZCode 不展开 agent frontmatter 里的环境变量，切换 provider/model 需跑此脚本（或 `/subagent-create` 命令）。跨平台 Python，同时支持 config.json 中 `provider` 为 dict / list 两种结构。详见 `scripts/README.md`。

## 插件二：wakita-governance-for-codex（Codex 管控，v1.0.0）

Codex 专用插件，提供适配 Codex 的操作检查、审计、工作规范和角色管理。安装与使用见 `docs/codex-子智能体方案.md`；角色与钩子生效取决于当前 Codex 的权限、加载和信任状态。

## 插件三：wakita-governance-for-dsh（DSH 管控，v0.2.1）

DSH 专用插件。DSH 的扩展模型是进程内 Host 插件（Cordis 插件），不是 `hooks.json`，因此用 `package.json` + `cordis.patch.yml` 声明，`index.js` 在 `apply()` 里注册：

- 危险操作拦截：`ctx.tools.guard()`（同步、单调，审批之后仍必达）
- 写操作审计：`tools/result` → `$DSH_HOME/wakita/audit.log`
- 工作规范：`ctx.systemPrompt.section()` 常驻系统提示
- 提交规范提醒：`tools/post-execute` → `git commit` 无中文时追加 notice（不阻断）
- 关键词提示：`agent/pre-step` → 命中打包 / 清理房间等关键词时追加领域提示
- `/audit`、`/lock`：`ctx.commands.register()`
- `using-wakita`：`ctx.skills.register()`
- 4 个角色：`@deepseek-ai/dsh-agent-preset` × 4 + `@deepseek-ai/dsh-tool-subagent` × 4（`wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace`）

角色正文、危险命令规则、工作规范、`using-wakita` 由 `scripts/sync-from-zcode.py` 从 `plugins/wakita-governance` 生成，不手改。安装与使用见 `docs/dsh-安装与使用.md`。本插件只做治理，39 个领域技能由插件四 `wakita-toolkit-for-dsh` 提供。

## 插件四：wakita-toolkit-for-dsh（DSH 技能包，v0.1.1）

把 `plugins/wakita-toolkit/skills/` 的 39 个领域 skill 搬进 DSH：`index.js` 在 `apply()` 里遍历包内 `skills/` 逐条 `ctx.skills.register()`，资源目录（`references/`、`scripts/`）随包分发、可按路径读取。

- 产物由 `scripts/sync-from-toolkit.py` 从 `plugins/wakita-toolkit/skills/` 生成（不手改）：复制 39 个技能、`when_to_use` → `whenToUse`（15 个）、`plugin-creator` → `zcode-plugin-creator`（平台限定，避免在 DSH 插件任务里误导）；实测 11 个技能带资源，共 32 个资源文件。
- 与 `wakita-toolkit`（ZCode/Codex 版）同源但形态不同：ZCode 读 `.claude-plugin` 协议；DSH 必须走 Host 插件注册（`package.json` + `cordis.patch.yml`），两者改一处要跑各自的同步脚本。
- 安装与验证见 `docs/dsh-安装与使用.md`；维护见 `plugins/wakita-toolkit-for-dsh/README.md`。

## 插件五：wakita-toolkit（开发工具包，v1.10.0）

领域 skill 集合，可按需独立开关。纯 skill 插件，不依赖外部 MCP 服务。

### 内置 skill（39 个）

| Skill | 用途 |
|-------|------|
| `ai-code-failure-modes` | AI 生成代码特有失败模式（stub 冒充/快乐路径/幻觉 API/配置未验证） |
| `brainstorm` | 创作性头脑风暴（画图、对比方案，只思考不写代码） |
| `canvas-interaction-space` | Canvas/WebGL 与 DOM 叠加层错位、屏幕像素 vs 模型空间交互规范 |
| `cd-deploy-verification` | CD 部署验证、回滚后诊断与部署事故边界（healthy ≠ deployed） |
| `chinese-commit-messages` | git commit message 强制中文 |
| `chinese-technical-writing` | 中文技术表达（spec/排障汇报/错误提示/代码注释） |
| `clean-home` | 清理房间：大模块结构审查编排入口（只路由，按步骤加载领域 skill） |
| `code-annotation` | 代码输出中文标注（变量名/函数名首次出现处附加翻译） |
| `code-reuse-audit` | 代码冗余审查与重构 |
| `code-structure-metrics` | 代码结构量化审查（硬编码/超长/理解困难/耦合） |
| `compose-cd-deploy-pitfalls` | Docker Compose CD 部署三类隐蔽陷阱与修复范式 |
| `config-sync-guard` | 跨环境同步可在线编辑配置的守卫流程（防覆盖用户新编辑/破坏性 DB 操作） |
| `display-source-normalization` | 多数据源展示模型 + 适配器规范化（渲染层禁来源分支） |
| `docker-compose-prod-default` | Docker Compose 生产/开发默认语义规范 |
| `docker-expert` | Docker 构建/部署最佳实践（含镜像源测试、超时预估） |
| `external-integration-doc` | 对外接口对接文档写作（契约交付物，禁止内部行话） |
| `frontend-dashboard-layout-spec` | 看板类页面布局与信息架构（观察窗口 > 统计报表） |
| `frontend-design-system-audit` | 前端设计系统一致性审查（令牌完整性/UI 库主题桥接/断点/跨 app 对齐） |
| `idempotent-migration` | 多步 DDL 迁移幂等守卫与大表锁窗 |
| `maxscript-pitfalls` | 3ds Max MaxScript 坑点指南 |
| `mysql-binlog-recovery` | MySQL binlog 前行镜像数据恢复流程 |
| `mysql-expert` | MySQL 表设计/索引/EXPLAIN/事务死锁/迁移规范 |
| `one-way-sync-antipattern` | 单向同步反模式审查（设计 vs 实现偏差检测） |
| `operate-through-channels` | 通过正确渠道修复：修代码不修数据 / 公开接口操作 / 端到端验证 |
| `param-refactor-semantic-audit` | 参数统一改造逐点语义审查（防机械批量加参数回归） |
| `playwright-cookie-injection-pitfalls` | Playwright cookie 注入持久化与浏览器会话排障 |
| `plugin-creator` | 创建/脚手架 ZCode 插件 |
| `production-config-sync` | 生产配置关联检查（改代码后检查 nginx/docker/CI 等关联配置是否需同步） |
| `project-baseline` | 项目基线检查（10 项最低交付底线） |
| `project-compliance-check` | 项目合规筛查（28 项生产前检查） |
| `pyinstaller-packaging` | Python 项目打包 .exe |
| `robust-architecture` | 分层架构/API 规范/目录结构/响应模型兜底 |
| `root-cause-no-patch` | 禁止临时补丁，必须定位根因 |
| `schema-migration-convergence` | 数据库迁移收敛（支持 7 种技术栈） |
| `silent-failure-audit` | 静默失败链路与展示层指标失真审计 |
| `spec-alignment-review` | 实现与 spec/需求对齐审查（偏离/假设/范围蔓延） |
| `taxonomy-normalization` | 分类字段批量归一化（label→code / 同义词 / 跨类组合） |
| `test-quality-principles` | 测试质量铁律与验证证据真实性 |
| `vue2-elementui-standards` | Vue2 + ElementUI 响应式组件与 CSS 令牌标准 |

## Hook 协议规范

- 所有 hook：stdin 读 JSON → stdout 输出 JSON，始终 `exit 0`
- 阻断机制靠 `permissionDecision: "deny"`，不靠退出码
- 异常一律降级为 `systemMessage` 告警，不阻塞正常工作
- Hook 脚本统一 `wakita-` 前缀，systemMessage 带 `[wakita]` 标识（与 mimosa 安全扫描区分，v2.6.0 起）
- 审计日志写入 `hooks/audit.log`（被 .gitignore 排除）

## 编码约定

- **语言**：Python 3.10+（hooks）、Markdown（skills/agents/commands）
- **提交信息**：中文内容 + 英文类型前缀（如 `feat:`、`fix:`、`chore:`）
- **写操作留痕**：所有 Edit/Write/Bash 写操作自动记入 audit.log
- **危险拦截规则**：见 `hooks/rules.py` 的 `DANGEROUS_COMMANDS`（危险命令黑名单）和 `DEFAULT_PROTECTED_FILES`（默认保护清单，v2.9.0 起为空，仅 `/lock` 显式加锁生效）
- **工作规范**：UserPromptSubmit 注入 9 条规范（中文提交/带行号证据/不臆测/危险拦截/复盘沉淀/分级动手/需求模糊先 brainstorm/同阶段复用子会话/大模块完成后 clean-home 结构审查）

## 版本更新规范（必须同时更新 4 处）

每次更新插件版本号时，必须同步更新以下文件，否则 ZCode 无法检测到新版本：

| # | 文件 | 更新内容 |
|---|------|----------|
| 1 | `plugins/<plugin>/.claude-plugin/plugin.json` | `version` 字段 |
| 2 | `.claude-plugin/marketplace.json` | 对应插件 `description` 中的版本号 |
| 3 | `plugins/<plugin>/templates/agents/*.md` | 如有模型等配置变更 |
| 4 | `AGENTS.md` + `README.md` | 版本号、skill 列表等文档 |

**ZCode 更新检测机制**：读取 marketplace.json 中 description 的版本号，与已安装版本对比。版本号相同则不触发更新提示。

## 文档

- `docs/codex-子智能体方案.md` — Codex 安装与使用
- `docs/dsh-安装与使用.md` — DSH 安装、验证与能力边界
- `docs/dsh-适配方案.md` — DSH 扩展点能力映射（分析稿）
- `docs/docker操作手册.md` — Docker 相关操作指南
- `docs/git操作手册.md` — Git 操作指南

## 注意事项

- 本仓库无标准构建系统（ZCode/Codex 插件无 pyproject.toml / package.json；DSH 插件自带 `package.json` 作为 bundle 清单）
- `audit.log` 和 `rules.protected.json` 被 .gitignore 排除，仅本地生效
- 所有修改必须命中 plugin 目录下的实际文件才能生效
- 主分支为 `main`，禁止强制推送（由 PreToolUse hook 保障）
- DSH 插件版本号以各自 `package.json` 为准（`plugins/wakita-governance-for-dsh/`、`plugins/wakita-toolkit-for-dsh/`），DSH 无 marketplace 自动检测，改完在插件页重载或重装
- 仓库根 `index.json` 是 DSH 插件市场索引（只列 DSH bundle）：改插件版本或 icon 后必须重跑 `node scripts/build-market-index.mjs` 并提交，否则市场里仍指旧 commit
