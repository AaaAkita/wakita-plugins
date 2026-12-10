# wakita-toolkit-for-dsh：39 个领域技能的 DSH 版插件

**日期**: 2026-12-10
**状态**: 开发完成
**完成日期**: 2026-12-10
**关联**: [wakita-governance-for-dsh 插件](wakita-governance-for-dsh-plugin.md)、[DSH 适配方案](../dsh-适配方案.md)、[四插件 AGENTS.md](../../AGENTS.md)

## 摘要

新增第四个插件 `plugins/wakita-toolkit-for-dsh/`，把 `wakita-toolkit` 的 39 个领域技能搬进 DSH：Host 插件在 `apply()` 里遍历包内 `skills/` 逐个 `ctx.skills.register()`，技能正文与资源随包分发。
技能内容由 `scripts/sync-from-toolkit.py` 从 `plugins/wakita-toolkit/skills/` 生成（只做 `when_to_use`→`whenToUse` 与 `plugin-creator` 平台限定），产物不手改。

## 背景与目标

- 问题：`using-wakita` 引用的 `brainstorm`、`clean-home`、`mysql-expert` 等 39 个技能只在 ZCode 侧存在（`.claude-plugin` 协议），DSH 读不到，工作流的大模块审查与领域知识全部缺位。
- 目标：DSH 里装一个 bundle 即得 39 个技能，可在 catalog 里被模型发现、按需加载，资源目录（references/scripts）仍可按路径读取。
- 成功标准：新会话 skill 目录出现 39 个技能（含改名的 `zcode-plugin-creator`）；`clean-home` 能加载并按其正文二次加载 `spec-alignment-review` 等下游技能；插件启停后能力随之出现/消失。

## 方案

- 目录：`plugins/wakita-toolkit-for-dsh/` 即 bundle 根（与 `wakita-governance-for-dsh` 同级同构）。
- 生成式同步（沿用 `plugins/wakita-governance-for-dsh/scripts/sync-from-zcode.py` 的先例）：
  - 复制 39 个技能目录（含 `references/`、`scripts/`、`assets/`、`agents/`；实测 11 个技能带资源，合计 32 个资源文件）；
  - 15 个技能的 `when_to_use:` 改成 `whenToUse:`（值/折叠块不动）；
  - `plugin-creator` → `zcode-plugin-creator`：目录改名、frontmatter `name` 改名、`description` 首句加「仅用于 ZCode 宿主」限定、正文顶部加一段平台提示（DSH 侧插件开发请用内置 `dsh-doc` / `official-plugins`）；
  - 生成 `data/manifest.json` 记录每个技能的源路径、文件数与 sha256，供冒烟测试与漂移检查。
- 运行时注册：`index.js` 在 `apply()` 里 `readdirSync(skillsDir)`，逐个读 SKILL.md → `parseSkillFile()` → `ctx.skills.register({ name, description, whenToUse, content, path, source:'runtime', invocation:{modelInvocable,userInvocable}, resourceBase:{kind:'directory',path:dirname(file)} })`；单个技能解析失败只 warn 跳过，全部失败则 warn 计数为 0。
- 为什么不用 `skill-filesystem` 扫盘：技能必须随插件启停、路径用 `import.meta.url` 自解析、升级版本一致（`docs/dsh-适配方案.md:89-91` 已论证）。

## 技术要点 ★

### 涉及文件

- `plugins/wakita-toolkit-for-dsh/package.json` — bundle 清单（`dsh.bundle.patch` / `engines.dsh ^0.2.3-alpha.2` / `files` 含 `skills`）
- `plugins/wakita-toolkit-for-dsh/cordis.patch.yml` — 一行 insert：Host 插件 row
- `plugins/wakita-toolkit-for-dsh/index.js` — apply() 遍历注册
- `plugins/wakita-toolkit-for-dsh/lib/skill-frontmatter.mjs` — 从 `plugins/wakita-governance-for-dsh/lib/skill-frontmatter.mjs` 复制（跨包不共享代码）
- `plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py` — 生成 `skills/` 与 `data/manifest.json`
- `plugins/wakita-toolkit-for-dsh/scripts/smoke-test.mjs` — 不依赖 DSH 运行时的产物自检
- `plugins/wakita-toolkit-for-dsh/skills/<39>/...` — 生成物
- `plugins/wakita-toolkit-for-dsh/locale/{zh,en}.json`、`docs/DETAIL.md`、`icon.png`（复制 `plugins/wakita-toolkit/icon.png`）、`README.md`
- `docs/dsh-安装与使用.md`、`AGENTS.md`、`README.md` — 四插件 → 五插件描述与验证清单
- `plugins/wakita-toolkit-for-dsh/package.json` 版本 `0.1.0`

### 数据结构

```json
// data/manifest.json
{"skills": [{"name": "clean-home", "source": "plugins/wakita-toolkit/skills/clean-home", "files": 1, "sha256": "<SKILL.md 摘要>", "renamedFrom": null}], "generatedAt": "..."}
```

### 关键约束

- 同步脚本必须**先全部构建校验、再统一写盘**（沿用 `sync-from-zcode.py:140-153` 的做法），中途失败不留半套产物。
- 脚本断言：技能数 = 39；`whenToUse` 非空 = 15；带资源技能 = 13；产物中不得出现 `when_to_use:` 行；除 `zcode-plugin-creator` 外不得出现 `ZCode`/`Codex`/`marketplace.json`/`zcode plugin` 字样。
- `plugin-creator` 不排除而是改名保留：本仓库同时维护 ZCode 插件，在 DSH 里开发 ZCode 插件是真实场景；改名 + 平台限定避免模型在 DSH 插件任务里误用。
- 资源目录必须整目录复制，只复制 SKILL.md 会让正文里的 `scripts/…`、`references/…` 引用断链且不报错。
- 注册 fail-open：单个技能异常不阻断其它 38 个；`ctx.skills.register` 同名同层「先注册者胜、后来者 warn + no-op」，因此旧 `wakita-toolkit-for-dsh` bundle 必须停用后再启用新插件（避免 40 个旧技能抢占）。
- 描述全量进 catalog（39 条约 7.5K 字符），与 ZCode 现状同量级；不额外加 `disableModelInvocation`。
- `engines.dsh` 锁 `^0.2.3-alpha.2`（prerelease 原样带后缀，见 `docs/dsh-适配方案.md:360`）。

## 备选方案

| 方案 | 优势 | 劣势 | 落选原因 |
|------|------|------|----------|
| 指向 `plugins/wakita-toolkit/skills` 的软链/相对路径 | 零重复、改一处生效 | 打包/远端安装后兄弟目录不存在 | 发行物必须自包含 |
| 用 `skill-filesystem` + `~/.dsh/skills` | 不用写插件 | 无启停开关、版本脱钩、装不了就没了 | 与「可独立开关」的插件架构冲突 |
| 只复制 SKILL.md | 体积小 | 11 个技能的引用断链且静默 | 资源必须随包 |
| 拆 core/extra 两个 bundle | catalog 更省 | `clean-home` 的 10 个下游跨 bundle | MVP 不拆（`docs/dsh-适配方案.md:352` 同一结论） |

## 影响范围

- 只新增目录与两份文档更新；不改 `wakita-governance` / `wakita-governance-for-codex` / `wakita-governance-for-dsh` 行为。
- 仓库体积增加约 240 KB（39 个技能 + 32 个资源文件），与 ZCode toolkit 同源，可接受。
- DSH 侧 catalog 增加 39 条摘要；技能正文按需加载，不常驻。

## 验收

1. `python plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py` 可重复运行，断言全过（39/15/11/32、无 `when_to_use:`、无宿主专有词残留）。
2. `node --check` 通过 `index.js` / `lib/skill-frontmatter.mjs`；`node scripts/smoke-test.mjs` 通过。
3. 安装后新会话 skill 目录出现 39 个技能，`zcode-plugin-creator` 描述带平台限定；`clean-home` 可加载并列出它引用的 13 个下游技能名。
4. 停用旧 `wakita-toolkit-for-dsh` bundle 后，catalog 里不出现重复技能名。

## 待确认

- [x] 39 条描述进 catalog 后是否触发 DSH 的 cap 截断：装后实机验证——新会话 skill 目录完整列出 39 个（含 `clean-home`、`zcode-plugin-creator`），未观察到截断，本期不做 `disableModelInvocation`。

## 实测修正（实施阶段）

- 资源基线以实测为准：**11 个技能带资源、共 32 个资源文件**（本文原写 13/33 是盘点笔误）；同步脚本与冒烟测试均以 11/32 断言。
- `icon` 源路径实为 `plugins/wakita-toolkit/assets/icon.png`。
- 仓库由四插件扩为**五插件**（`wakita-governance-for-dsh` + `wakita-toolkit-for-dsh` 分立）。
- 产物 SKILL.md 行尾为 LF（Python 文本模式读取所定），资源文件按字节复制保真。
