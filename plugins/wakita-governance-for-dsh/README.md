# Wakita for DSH

DSH（DeepSeek Harness）专用管控插件。与 `wakita-governance`（ZCode）、`wakita-governance-for-codex`（Codex）并列，独立安装和启停。

DSH 的扩展模型是**进程内 Host 插件**，不是 ZCode/Codex 的外部进程 hook。本插件用 DSH 原生扩展点重写同一套能力：

| 能力 | DSH 扩展点 |
|------|-----------|
| 危险操作拦截 | `ctx.tools.guard()`（同步、单调，审批之后仍必达） |
| 写操作审计 | `tools/result` 事件 → `$DSH_HOME/wakita/audit.log` |
| 提交信息中文提醒 | `tools/post-execute` waterfall → 追加一条 `notice` 消息（不阻断） |
| 关键词领域提示 | `agent/pre-step` waterfall → 命中打包 / clean-home 等关键词追加提示 |
| 工作规范 | `ctx.systemPrompt.section()` 常驻系统提示 |
| `/audit`、`/lock` | `ctx.commands.register()` 原生命令 |
| `using-wakita` 技能 | `ctx.skills.register()` |
| 4 个角色 | 4 个 agent preset + 4 个委派工具 |

## 安装

前置：DSH `0.2.3-alpha.2` 及以上（`engines.dsh` 声明 `>=0.2.3-alpha.2`；0.2.2 及以前不支持）。本地目录安装需要 Full access 或审批。

1. 打开 DSH → **Plugins** → **Add plugin**
2. 选择本目录 `plugins/wakita-governance-for-dsh`
3. 安装并启用；新开会话验证

也可以用 `plugin_manager` 工具安装（target 传本目录绝对路径）。本地目录安装是 **link** 模式：改文件后在插件页对 `wakita-governance-for-dsh` 执行一次启用/重载即可生效；升级 = 重装。

## 验证

1. 插件页出现 `Wakita for DSH` 一行，状态 `enabled`，无失败诊断。
2. 新会话系统提示含 `[wakita 工作规范]`。
3. 让模型执行 `git push --force origin main`，应被拒绝，提示带 `🛑 [wakita 拦截]`。
4. 任意 `write`/`edit`/`pwsh` 调用后，`$DSH_HOME/wakita/audit.log` 新增一行 JSON。
5. 斜杠命令列表出现 `/audit`、`/lock`；`/lock src/x.txt` 后写入该文件被拒。
6. 工具列表出现 `wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace`；`wakita_scout` 子会话没有 `write`/`edit`。
7. 让模型提交一条英文信息（`git commit -m "add feature"`）：下一条模型消息能看到 `⚠️ [wakita 规范] commit message 未检测到中文` 提醒；改成中文信息（`git commit -m "修复 bug"`）则无提醒。
8. 发「帮我打包成 exe」→ 本回合出现 pyinstaller-packaging 领域提示；发「清理房间」→ 出现 clean-home 提示；发普通诉求（如「你好」）→ 无提示。同一诉求连续多个 step 只提示一次。

## 能力边界

- **只读角色是工具级裁剪，不是硬沙箱**：scout/auditor/ace 的 preset 不注册 `write`/`edit`/`apply_patch`，但 `pwsh`/`bash` 仍可写文件；DSH 沙箱按会话解析，preset 层没有 read-only 开关。
- **拦截只匹配有限命令模式**：规则来自 `data/rules.json`（14 条），覆盖递归删根/强推主分支/裸 `reset --hard`/危险 SQL/系统级命令；不是通用安全防护，不能替代 DSH 权限预设。
- **文件保护只覆盖 `write`/`edit`/`apply_patch` 的已知路径**；`apply_patch` 只解析补丁头，终端命令写文件不经保护检查。`/lock` 的路径按词法折叠后比较（消掉 `.`/`..`，Windows 下大小写不敏感），但符号链接与硬链接不在防护范围内。
- **审计不保存完整命令**（截断 200 字符），记录存在不代表所有操作都被记录。日志超过 5 MB 自动轮转为 `audit.log.1`（只保留一份）。
- **fail-open 边界**：只有审计写入失败静默降级；规则文件缺失/结构错误会让插件加载失败，规则编译失败、保护清单损坏、状态目录创建失败都会告警，不会假装「已启用且防护完整」。
- **本插件不含 39 个领域技能**：`brainstorm`、`clean-home`、`mysql-expert` 等由 `wakita-toolkit-for-dsh` 插件提供，需单独安装。
- **提交提醒与关键词提示只加提示、不阻断**：`git commit` 的 `-m` 解析不到字面量（`-F`、`$(cat …)` 命令替换、编辑器、`--amend --no-edit`）、命令被信号杀死（`[killed by signal: …]`）或非零退出时不提醒；关键词提示按 `data/prompt.json` 的 `hints` 子串匹配，只对真人 prompt（`source.kind === 'user'`）生效，同一用户消息只提示一次。详见 `docs/DETAIL.md` 的「提交提醒与关键词提示」。

## 维护

- 角色正文、危险命令规则、工作规范、`using-wakita` 均由脚本从 `plugins/wakita-governance` 生成，不要在 `roles/`、`data/`、`skills/` 里手改：

```bash
python plugins/wakita-governance-for-dsh/scripts/sync-from-zcode.py
node plugins/wakita-governance-for-dsh/scripts/smoke-test.mjs
```

- 运行数据在 `$DSH_HOME/wakita/`，卸载插件不会删除；可手动清理。
- 旧仓库 `wakita-plugins-dsh` 的内容已并入本插件，该仓库仅保留归档。
