# wakita-plugins

Wakita 自托管插件仓库：ZCode、Codex、DSH 各有独立的管控插件；ZCode 与 Codex 共用领域技能库，DSH 有自己的技能包（宿主插件形态不同）。

## 架构

```text
wakita-plugins
├── wakita-governance（v3.0.0）：ZCode 操作检查、审计、工作规范与子智能体
├── wakita-governance-for-codex（v1.0.0）：Codex 操作检查、审计、工作规范与子智能体
├── wakita-governance-for-dsh（v0.2.1）：DSH 危险拦截、审计、工作规范、命令、提交/关键词提醒与四个角色 preset
├── wakita-toolkit（v1.10.0）：ZCode / Codex 使用的通用领域技能库
└── wakita-toolkit-for-dsh（v0.1.1）：DSH 版领域技能包（39 个 skill 随插件注册）
```

五个插件独立安装；按使用的工具选择相应管控插件，领域技能库按需安装。

## 插件详情

### wakita-governance — ZCode 管控核心

#### 🛡️ 危险操作拦截（PreToolUse hook）

工具执行**前**拦截，命中即阻断：
- `rm -rf /`、`rm -rf ~`、`rm -rf C:\` 等根目录递归删除
- `git push --force` 到 main/master
- 裸 `git reset --hard`（无目标 commit）
- `DROP TABLE` / `DROP DATABASE` / `TRUNCATE TABLE`
- `chmod -R 777 /`、`mkfs`、fork bomb
- 编辑/写入通过 `/lock` 明确加入保护清单的文件（默认清单为空）

#### 📝 审计留痕与提交规范（PostToolUse hook）

- 所有 Edit/Write/Bash 写操作记入 `audit.log`
- `git commit` 校验 message 是否中文

#### 💬 工作规范注入（UserPromptSubmit hook）

每次提交 prompt 时注入 9 条规范提示（含大模块完成后加载 `clean-home` 做结构审查）。

#### 🤖 子智能体（4 个，用户级生成）

- `wakita-scout` - 代码库探索专家（只读，编码前侦察现有结构）
- `wakita-auditor` - 代码审查员（对照规范查问题，带文件:行号证据）
- `wakita-builder` - 代码实现专家（按 Spec/Plan 写代码 + 自验证）
- `wakita-ace` - 攻坚专家（常规手段失效或严重 Bug 多次复现时，做证据链根因分析与最小变更方案设计）

自 v2.4.0 起插件不再随包分发 agent，首次使用运行 `/subagent-create` 把模板渲染写入 `~/.zcode/agents/`（frontmatter 含 `model:` + `thoughtLevel:` + `injectAgentsMd:`），重开会话后可调遣，用户可自由编辑。

四个 agent 统一采用「结果回传协议」，向主智能体回传状态/产出物/验证结果/关键决策/依赖与风险/下一步建议，`partial` 不得谎报为 `success`。


#### 📚 内置 skill（1 个）

`using-wakita` - 任务分级与子智能体调度规范

#### 🔧 命令

- `/audit [行数]` - 查看最近审计日志
- `/lock <文件路径>` - 临时加锁保护文件
- `/subagent-create` - 交互式生成/切换四个用户级子智能体（scout/auditor/builder/ace）的运行模型与思考强度


##### `/subagent-create` 命令详解

子智能体以用户级文件存在于 `~/.zcode/agents/`，frontmatter 的 `model:` / `thoughtLevel:` 需注入真实值（ZCode 不展开环境变量）。`/subagent-create` 首次运行即生成四个子智能体，后续运行用于切换 model / thoughtLevel。两种用法：

| 用法 | 说明 | 适用场景 |
|------|------|----------|
| `/subagent-create` | 交互式：读取本机 `~/.zcode/v2/config.json`，用 `AskUserQuestion` 列出可用 provider/model 供选择，dry-run 确认后写入 | 不熟悉 config.json 结构，或想可视化挑选（推荐） |
| `/subagent-create <provider> <model>` | 直连模式：跳过选择，直接注入指定 provider+model | 已在别处查过 provider key，或要注入默认列表里被过滤掉的 provider |

**交互式流程**：列出已启用 provider → 选 model → dry-run 展示计划 → 确认后写入 `~/.zcode/agents/` 四个 agent 文件（已有文件写前自动备份 `.bak`）→ 提示生效方式。

**provider 过滤规则**：交互式默认只列出 `enabled: true` 的 provider，未启用的（如未填 API Key 的 GLM 官方 API、未开通的 Kimi）会被自动排除，避免选了无法调用的 provider。需要查看全部（含未启用）时，直连模式不受此限制，或手动跑脚本加 `--all`。

> ⚠️ **生效方式**：ZCode 当前无热重载/重置会话功能（关注官方更新），写入后需**关闭并重开当前会话**或**重启 ZCode 客户端**才能生效。
>
> ⚠️ **插件升级提示**：升级至 v2.4.0 后插件级 `wakita-governance:wakita-*` agent 自动消失，仅保留用户级版本。

进阶用法（直接跑脚本，适合 CI/脚本化场景）见 [`scripts/README.md`](plugins/wakita-governance/scripts/README.md)，命令完整执行规范见 [`commands/subagent-create.md`](plugins/wakita-governance/commands/subagent-create.md)。

#### ⚙️ 安装后配置脚本（命令行直连）

除 `/subagent-create` 命令外，也可直接跑 `inject-agent-model.py` 脚本，适合 CI/脚本化场景或已知 provider key 的用户：

```bash
# 列出已启用的 provider/model（默认排除未启用项；加 --all 看全部）
python plugins/wakita-governance/scripts/inject-agent-model.py --list

# 生成/切换到指定 provider/model（先 dry-run 确认，再加 --apply 写入 ~/.zcode/agents/）
python plugins/wakita-governance/scripts/inject-agent-model.py --provider <key> --model <id>
python plugins/wakita-governance/scripts/inject-agent-model.py --provider <key> --model <id> --apply

# 覆盖思考强度（默认取模板值 max）
python plugins/wakita-governance/scripts/inject-agent-model.py --thought-level high --apply

# 输出 JSON 供程序解析（CI/脚本化场景）
python plugins/wakita-governance/scripts/inject-agent-model.py --json
```

跨平台 Python，同时支持 config.json 中 `provider` 为 dict / list 两种结构。详见 `scripts/README.md`。

### wakita-governance-for-codex — Codex 管控插件

Codex 专用插件，提供适配 Codex 的操作检查、审计、工作提醒和四个子智能体角色。插件安装、角色配置、权限与钩子信任是不同步骤；请按 [Codex 使用指南](docs/codex-子智能体方案.md)逐项检查。

保护只覆盖钩子支持并实际检查的操作，不能代替 Codex 自身权限控制。运行数据与 ZCode 隔离，旧数据不会自动覆盖迁移。

---

### wakita-governance-for-dsh — DSH 管控插件

DSH 专用插件。DSH 没有 `hooks.json` 进程协议，本插件是进程内 Host 插件，用 DSH 原生扩展点重写同一套能力：

- 危险操作拦截：`ctx.tools.guard()`（审批之后仍必达）
- 写操作审计：`tools/result` → `$DSH_HOME/wakita/audit.log`
- 工作规范：`ctx.systemPrompt.section()` 常驻系统提示
- 提交规范提醒：`tools/post-execute` → `git commit` 无中文时追加提醒（不阻断）
- 关键词提示：`agent/pre-step` → 命中打包 / 清理房间等关键词时追加领域提示
- `/audit`、`/lock`：原生斜杠命令
- 四个角色：`wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace`（agent preset + 委派工具）

安装、验证与能力边界见 [DSH 安装与使用](docs/dsh-安装与使用.md)。本插件只做治理，39 个领域技能由 [wakita-toolkit-for-dsh](#wakita-toolkit-for-dsh--dsh-技能包) 提供。

---

### wakita-toolkit-for-dsh — DSH 技能包

`wakita-toolkit` 的 DSH 版：39 个领域 skill 随插件注册进 DSH 技能目录，`clean-home`、`brainstorm`、`mysql-expert` 等在 DSH 会话里可直接加载。

- 技能产物由 `scripts/sync-from-toolkit.py` 从 `plugins/wakita-toolkit/skills/` 生成（`when_to_use` → `whenToUse`，`plugin-creator` → 带平台限定的 `zcode-plugin-creator`）
- 资源目录（`references/`、`scripts/`）随包分发，可按路径读取
- 维护命令：`python plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py` + `node plugins/wakita-toolkit-for-dsh/scripts/smoke-test.mjs`

---

### wakita-toolkit - 开发工具包

#### 📚 内置 skill（39 个）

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

---

## 安装

### ZCode：添加为 marketplace

```bash
# 1. 添加 marketplace
/plugin marketplace add E:\software\wakita-plugins
# 或推到 GitHub 后用：
# /plugin marketplace add https://github.com/AaaAkita/wakita-plugins

# 2. 安装插件（可只装一个，也可都装）
/plugin install wakita-governance@wakita-plugins
/plugin install wakita-toolkit@wakita-plugins
```

### ZCode：直接挂载

将 `plugins/wakita-governance` 和/或 `plugins/wakita-toolkit` 复制到 `~/.zcode/cli/plugins/cache/wakita-plugins/` 对应目录，并在 `installed_plugins.json` 中登记。

### Codex：安装和使用

在 Codex 的插件管理界面添加本仓库市场，找到并启用 `wakita-governance-for-codex`。再按 [Codex 使用指南](docs/codex-子智能体方案.md)安装角色、检查钩子信任，并选择是否安装通用技能库。该插件带本地钩子，需在支持本地插件钩子的环境手动安装。

### DSH：安装和使用

在 DSH 插件页 **Add plugin** 依次选择 `plugins/wakita-governance-for-dsh`（治理）与 `plugins/wakita-toolkit-for-dsh`（39 个领域技能）目录，安装并启用；或让模型调用 `plugin_manager install_bundle` 传目录绝对路径。本地目录安装是 link 模式，改文件后在插件页重载即可生效。详见 [DSH 安装与使用](docs/dsh-安装与使用.md)。

## 目录结构

```text
wakita-plugins/
├── .claude-plugin/marketplace.json  # 仓库插件市场（ZCode）
├── plugins/
│   ├── wakita-governance/            # ZCode 管控插件
│   ├── wakita-governance-for-codex/  # Codex 管控插件
│   ├── wakita-governance-for-dsh/    # DSH 管控插件
│   ├── wakita-toolkit/               # ZCode / Codex 通用领域技能库
│   └── wakita-toolkit-for-dsh/       # DSH 领域技能包
├── docs/
└── README.md
```

## 自定义规则

### 修改 ZCode 危险命令黑名单

编辑 `plugins/wakita-governance/hooks/rules.py` 的 `DANGEROUS_COMMANDS` 列表。

### 修改 ZCode 默认保护文件

编辑 `rules.py` 的 `DEFAULT_PROTECTED_FILES` 列表。

运行时用 `/lock <文件>` 追加的文件存在 `hooks/rules.protected.json`（被 .gitignore 排除，仅本地生效）。

## ZCode 技术说明

- Hook 协议：stdin 读 JSON，stdout 输出 JSON，始终 `exit 0`。阻断靠 `permissionDecision: "deny"`，不靠退出码。
- 审计日志在 `hooks/audit.log`（被 .gitignore 排除）。
- 所有 hook 异常都降级为 `systemMessage` 告警，绝不阻塞正常工作。

## License

私有仓库，仅供本人使用。
