# Wakita Toolkit for DSH

DSH（DeepSeek Harness）版开发工具包。把 `plugins/wakita-toolkit`（ZCode 侧）的 **39 个领域技能**搬进 DSH：Host 插件在 `apply()` 里遍历包内 `skills/`，逐个 `ctx.skills.register()`，技能随插件安装/启停。

与 `wakita-governance-for-dsh`（管控核心：拦截 / 审计 / 工作规范 / 命令 / 4 个角色）并列，互不依赖：本插件只注册技能。

| 能力 | DSH 扩展点 |
|------|-----------|
| 39 个领域技能 | `ctx.skills.register()`（`apply()` 里遍历包内 `skills/`） |
| 技能资源（`references/`、`scripts/`、`assets/`、`agents/`） | 整目录随包分发，注册时 `resourceBase` 指向技能目录 |
| `when_to_use` 触发说明 | 生成时改成 DSH 认的驼峰 `whenToUse` |

## 安装

前置：DSH `0.2.3-alpha.2` 及以上（`engines.dsh` 声明 `>=0.2.3-alpha.2`；0.2.2 及以前不支持）。本地目录安装需要 Full access 或审批。

1. 打开 DSH → **Plugins** → **Add plugin**
2. 选择本目录 `plugins/wakita-toolkit-for-dsh`
3. 安装并启用；新开会话验证

也可以用 `plugin_manager` 工具安装（target 传本目录绝对路径）。本地目录安装是 **link** 模式：改文件后在插件页对 `wakita-toolkit-for-dsh` 执行一次启用/重载即可生效；升级 = 重装。

> 同时装着旧仓库里的同名 toolkit bundle 时，先停用旧的再启用新的：`ctx.skills.register` 同名技能「先注册者胜、后来者 warn + no-op」，两套同名技能会让新版静默失效。

## 验证

1. 插件页出现 `Wakita 开发工具包（DSH 版）` 一行，状态 `enabled`，无失败诊断。
2. 新会话的技能目录出现 39 个技能：`brainstorm`、`clean-home`、`mysql-expert` 等，且含改名后的 `zcode-plugin-creator`（描述以「仅用于 ZCode 宿主」开头）。
3. 加载 `clean-home`，其正文引用的下游技能（`spec-alignment-review`、`robust-architecture` 等）能在目录里找到。
4. 带资源的技能可按路径读取，例如 `docker-expert` 的 `references/`、`schema-migration-convergence` 的 `references/`。
5. 停用本插件后，上述技能从新会话目录消失（能力随插件启停）。

## 能力边界

- **只注册技能，不做任何管控**：拦截 / 审计 / 工作规范 / 命令 / 角色都在 `wakita-governance-for-dsh` 里；只装本插件不会得到任何防护。
- **不含 `using-wakita`**：工作流技能由 `wakita-governance-for-dsh` 注册，避免同名技能重复注册。
- **技能正文与 ZCode 侧内容一致**（除 `when_to_use` 改名与 `plugin-creator` 平台限定；行尾统一为 LF），包括 POSIX 风格的 `bash` 示例；Windows 下需自行换成 `pwsh` 写法。
- **`zcode-plugin-creator` 是平台限定技能**：它只适用于 ZCode 插件；DSH 插件开发请用内置 `dsh-doc` / `official-plugins` 技能。
- **资源文件按路径读取，不做注入**：模型要自己 `read` 技能目录下的 `references/…`、`scripts/…`；插件的 `resourceBase` 只提供基准目录。
- **catalog 增加 39 条摘要**（约 7.5K 字符），与 ZCode 现状同量级；若宿主目录有 cap 导致截断，再评估低频技能加 `disableModelInvocation`。

## 维护

- `skills/` 与 `data/manifest.json` 都是生成物，**不要手改**，改动来自 `plugins/wakita-toolkit/skills/`：

```bash
python plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py
node plugins/wakita-toolkit-for-dsh/scripts/smoke-test.mjs
```

- 同步脚本幂等：先全部在内存里构建并校验（39 技能 / 15 个 `whenToUse` / 11 个带资源技能共 32 个资源文件 / 无 `when_to_use:` 残留 / 除 `zcode-plugin-creator` 外无宿主专有词），任一断言不过直接退出，不留半套产物；产物未变时沿用旧 `generatedAt`，重复运行字节一致。
- 技能清单与平台限定细节见 `docs/DETAIL.md`。
