# Wakita 开发工具包（DSH 版）

把 `plugins/wakita-toolkit`（ZCode 侧开发工具包）的 39 个领域技能搬进 DSH。本 bundle 只有一件事：Host 插件在 `apply()` 里遍历包内 `skills/`，逐个 `ctx.skills.register()`，技能随插件安装/启停。

## 提供什么

| 能力 | ZCode 侧现状 | DSH 实现 |
|---|---|---|
| 39 个领域技能 | `.claude-plugin` + `skills/`（宿主动态发现） | 随包分发 `skills/`，`apply()` 里逐个 `ctx.skills.register()` |
| 技能资源（`references/`、`scripts/`、`assets/`、`agents/`） | 与 `SKILL.md` 同目录 | 整目录复制；注册时 `resourceBase` 指向技能目录，模型可按路径读取 |
| `when_to_use` 触发说明 | 下划线 key，ZCode 认 | 生成时改成驼峰 `whenToUse`（DSH 只认驼峰，下划线会被静默丢弃） |
| 启停 | 插件开关 | 插件开关（同名技能「先注册者胜、后来者 warn + no-op」，重复安装的旧 bundle 必须先停用） |

技能正文按需加载，只有 `description` 进技能目录（39 条约 7.5K 字符，与 ZCode 现状同量级）。

## 39 个技能一览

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
| `zcode-plugin-creator` | 创建/脚手架 **ZCode** 插件（平台限定，见下节） |

## `zcode-plugin-creator` 的平台限定

源技能 `plugin-creator` 是整套 ZCode 插件协议（`.claude-plugin/plugin.json`、个人 marketplace、`zcode plugin` CLI、cachebuster 重装流程），在 DSH 里直接照做会产出错误结构。处理方式是**改名保留 + 平台限定**，不是删掉：

- 目录与 frontmatter `name` 都改成 `zcode-plugin-creator`；
- `description` 首句加「仅用于 ZCode 宿主（本仓库 ZCode 插件开发）；DSH 插件开发请用内置 `dsh-doc` / `official-plugins` 技能。」；
- 正文 `# Plugin Creator` 之后插入平台限定说明，指明 DSH 插件用 `package.json` + `cordis.patch.yml`，不要套用本文流程。

保留的理由：本仓库同时维护 ZCode 插件，在 DSH 会话里开发 ZCode 插件是真实场景；改名 + 限定避免模型在 DSH 插件任务里误用它的目录结构与安装流程。

## 与 `wakita-governance-for-dsh` 的分工

| | `wakita-governance-for-dsh` | `wakita-toolkit-for-dsh`（本插件） |
|---|---|---|
| 定位 | 管控核心：拦截 / 审计 / 工作规范 / `/audit` `/lock` / 4 个角色 | 领域知识：39 个技能，纯文本随包 |
| 依赖 | `tools` / `systemPrompt` / `skills` 服务 | 只依赖 `skills` 服务 |
| 技能 | 1 个（`using-wakita`） | 39 个（不含 `using-wakita`） |
| 启停 | 可独立启停 | 可独立启停；两者互不依赖，装任一都能用 |

`using-wakita` 里提到的 `brainstorm`、`clean-home`、`mysql-expert` 等由本插件提供；本插件不提供工作流本身。

## 维护命令

```bash
# 从 plugins/wakita-toolkit/skills/ 重新生成 skills/ 与 data/manifest.json（幂等，可重复跑）
python plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py

# 不依赖 DSH 运行时的自检（39 / 15 / 11 / 32 资源文件 / 无 when_to_use: 残留 / manifest 摘要一致 / mock apply() 注册 39 个）
node plugins/wakita-toolkit-for-dsh/scripts/smoke-test.mjs
```

- `skills/` 与 `data/manifest.json` 都是生成物，**不要手改**：改了下次同步会被覆盖。
- 同步脚本先全部在内存里构建并校验（技能数、`whenToUse` 数、资源数、禁用词），任一断言不过直接 `sys.exit(1)`，不会留下半套产物。
- 脚本会清掉本插件 `skills/` 下名字不在已知集合里的目录，以及已知技能目录内源端已删除的旧文件。
- 源头新增/删除带资源的技能时，需要同步调整脚本顶部的 `EXPECTED_RESOURCE_SKILLS` / `EXPECTED_RESOURCE_FILES`（当前实测 11 / 32）。

## 已知差异 / 限制

1. **不含 `using-wakita`**：工作流技能由 `wakita-governance-for-dsh` 注册，避免同名技能重复注册（宿主导航为「先注册者胜、后来者 warn + no-op」）。
2. **资源路径依赖 `resourceBase`**：技能正文里的 `scripts/…`、`references/…` 是相对技能目录的路径，模型需要按 DSH 给出的资源目录读取；不保证特定宿主版本的默认 cwd。
3. **catalog 体积**：39 条 `description` 全部进技能目录，约 7.5K 字符；若宿主的目录有 cap 导致截断，再评估给低频技能加 `disableModelInvocation`。
4. **不改技能内容**：除 `when_to_use` 改名与 `plugin-creator` 平台限定外，正文内容与 ZCode 侧一致（行尾统一为 LF，含 POSIX 示例命令）；技能里的 `bash` 示例在 Windows 下需自行换成 `pwsh` 写法。
5. **`.agents/config-correlation.json` 不是本插件的资源**：`production-config-sync` 正文把它描述为「项目根目录」下的项目级约定文件，由使用方项目自行维护，不在技能包内。
