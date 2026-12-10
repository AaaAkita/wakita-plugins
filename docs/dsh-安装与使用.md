# Wakita for DSH 安装与使用

`wakita-for-dsh` 是 DSH 专用管控插件；`wakita-governance` 用于 ZCode，`wakita-for-codex` 用于 Codex，`wakita-toolkit` 是领域技能库。四个插件各自安装和启用。

## 第一步：安装插件

在 DSH 中打开 **Plugins**（插件页），点 **Add plugin**（添加插件），选择本仓库的 `plugins/wakita-for-dsh` 目录，安装并启用。安装本地目录插件需要 Full access 或审批。

也可以用模型工具 `plugin_manager` 安装，target 传目录绝对路径：

```text
plugin_manager install_bundle E:\software\wakita-plugins\plugins\wakita-for-dsh
```

本地目录安装是 **link** 模式：改文件后在插件页对 `wakita-for-dsh` 执行一次启用/重载即可生效；升级 = 重装。

> 旧仓库 `wakita-plugins-dsh` 已并入本插件。如果之前装过旧版，请先在插件页移除旧的两个 bundle，再安装本插件，避免同一 socket/工具重复注册。

## 第二步：验证能力

新开一个会话，逐项确认：

| 项 | 怎么验证 |
|---|---|
| 插件已启用 | 插件页 `Wakita for DSH` 行状态 `enabled`，无失败诊断 |
| 工作规范 | 系统提示中出现 `[wakita 工作规范]` |
| 危险拦截 | 让模型执行 `git push --force origin main`，应被拒绝并带 `🛑 [wakita 拦截]` |
| 审计 | 任意 `write`/`edit`/`pwsh` 后用 `/audit 5` 查看新增记录 |
| 文件保护 | `/lock src/x.txt` 后让模型写该文件，应被拒绝 |
| 角色 | 工具列表出现 `wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace` |
| 只读角色 | 让 `wakita_scout` 报告可用工具，不应有 `write`/`edit` |

审计日志默认在 `$DSH_HOME/wakita/audit.log`（Windows 通常是 `C:\Users\<你>\.dsh\wakita\audit.log`）。

## 第三步：使用四个角色

四个角色是四个工具，各自带独立 preset：

- `wakita_scout`：只读探索，输出带文件:行号的报告
- `wakita_builder`：按 Spec/Plan 实现并自验证
- `wakita_auditor`：只读审查，逐条带文件:行号
- `wakita_ace`：深水区 Bug 的只读根因分析，输出最小变更方案

子代理继承父会话模型。要固定某角色的模型/思考强度，改 `plugins/wakita-for-dsh/cordis.patch.yml` 里对应委派工具行的 `agentOptions`：

```yaml
- id: tool-wakita-scout
  name: '@deepseek-ai/dsh-tool-subagent'
  config:
    provider: spawn
    toolName: wakita_scout
    agentPreset: wakita-scout
    agentOptions:
      provider: <provider>
      model: <model>
      reasoningEffort: <effort>
```

同一任务/阶段/角色优先用 `send_message` 带原子代理名继续，不要无理由新开。

## 领域技能（暂未提供 DSH 版）

`using-wakita` 里引用的 `brainstorm`、`clean-home` 等 39 个领域技能来自 `wakita-toolkit`。当前本仓库的 toolkit 只面向 ZCode（`.claude-plugin` 协议），DSH 读不到。需要时再单独提供 DSH 版 toolkit 入口；本次未实现。

## 修改与排障

角色正文、规则、规范、`using-wakita` 由脚本从 `plugins/wakita-governance` 生成：

```bash
python plugins/wakita-for-dsh/scripts/sync-from-zcode.py
node plugins/wakita-for-dsh/scripts/smoke-test.mjs
```

- 改完生成物后在插件页重载 `wakita-for-dsh`。
- 运行数据在 `$DSH_HOME/wakita/`，卸载插件不会删除。
- 拦截规则在 `data/rules.json`；保护清单在 `$DSH_HOME/wakita/protected.json`。
- 危险命令只匹配已列入规则的文本模式；插件异常时会放行并记录告警。它是额外防线，不能替代 DSH 的权限预设与沙箱。
- 审计日志超过 5 MB 自动轮转为 `audit.log.1`（只保留一份）；日志写入失败静默降级，但规则文件损坏会让插件加载失败，不会静默少规则。
