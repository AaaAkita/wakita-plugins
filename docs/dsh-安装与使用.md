# Wakita for DSH 安装与使用

`wakita-governance-for-dsh` 是 DSH 专用管控插件；`wakita-toolkit-for-dsh` 提供 39 个领域技能；`wakita-governance` 用于 ZCode，`wakita-governance-for-codex` 用于 Codex，`wakita-toolkit` 是 ZCode/Codex 的领域技能库。五个插件各自安装和启用。

## 第一步：安装插件

在 DSH 中打开 **Plugins**（插件页），点 **Add plugin**（添加插件），依次选择本仓库的两个目录，安装并启用：

1. `plugins/wakita-governance-for-dsh` — 危险拦截、审计、工作规范、`/audit` `/lock`、提交/关键词提醒、四个角色
2. `plugins/wakita-toolkit-for-dsh` — 39 个领域技能（`clean-home`、`brainstorm`、`mysql-expert` 等）

安装本地目录插件需要 Full access 或审批。也可以用模型工具 `plugin_manager` 安装，target 传目录绝对路径：

```text
plugin_manager install_bundle E:\software\wakita-plugins\plugins\wakita-governance-for-dsh
plugin_manager install_bundle E:\software\wakita-plugins\plugins\wakita-toolkit-for-dsh
```

本地目录安装是 **link** 模式：改文件后在插件页对对应插件执行一次启用/重载即可生效；升级 = 重装。

> 旧仓库 `wakita-plugins-dsh` 的两个 bundle（旧仓库里的 governance / toolkit 各一个）已并入本仓库的新插件。如果之前装过旧版，**先移除旧的两个 bundle，再装本仓库的两个插件**，避免同一 socket/工具/技能重复注册（同名技能先注册者胜，旧 bundle 会抢占新插件的技能名）。

## 第二步：验证能力

新开一个会话，逐项确认：

| 项 | 怎么验证 |
|---|---|
| 插件已启用 | 插件页 `Wakita for DSH` 与 `Wakita Toolkit` 两行状态 `enabled`，无失败诊断 |
| 工作规范 | 系统提示中出现 `[wakita 工作规范]` |
| 危险拦截 | 让模型执行 `git push --force origin main`，应被拒绝并带 `🛑 [wakita 拦截]` |
| 审计 | 任意 `write`/`edit`/`pwsh` 后用 `/audit 5` 查看新增记录 |
| 文件保护 | `/lock src/x.txt` 后让模型写该文件，应被拒绝 |
| 角色 | 工具列表出现 `wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace` |
| 只读角色 | 让 `wakita_scout` 报告可用工具，不应有 `write`/`edit` |
| 提交提醒 | 在临时仓库 `git commit -m "add feature"`，下一步应看到提示改用中文；用中文提交则无提示 |
| 关键词提示 | 发「帮我打包成 exe」应看到打包提示；发「清理房间」应看到 clean-home 提示；普通诉求无提示 |
| 领域技能 | skill 目录出现 39 个技能（含 `clean-home`、`brainstorm`、`zcode-plugin-creator`）；`clean-home` 可加载 |

审计日志默认在 `$DSH_HOME/wakita/audit.log`（Windows 通常是 `C:\Users\<你>\.dsh\wakita\audit.log`）。

## 第三步：使用四个角色

四个角色是四个工具，各自带独立 preset：

- `wakita_scout`：只读探索，输出带文件:行号的报告
- `wakita_builder`：按 Spec/Plan 实现并自验证
- `wakita_auditor`：只读审查，逐条带文件:行号
- `wakita_ace`：深水区 Bug 的只读根因分析，输出最小变更方案

子代理继承父会话模型。要固定某角色的模型/思考强度，改 `plugins/wakita-governance-for-dsh/cordis.patch.yml` 里对应委派工具行的 `agentOptions`：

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

## 领域技能（wakita-toolkit-for-dsh）

39 个领域技能来自 `plugins/wakita-toolkit/skills/`，由 `plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py` 生成 DSH 产物：

- `when_to_use` → `whenToUse`（DSH 只认驼峰，下划线会被静默忽略）；
- `plugin-creator` → `zcode-plugin-creator`：该技能只服务 ZCode 插件协议，改名并在描述/正文加平台限定，避免在 DSH 插件任务里把模型引向不存在的 `zcode` 命令；
- 实测 11 个技能带资源目录（合计 32 个文件），随包复制，正文里的 `references/…`、`scripts/…` 仍可按路径读取。

修改 ZCode 侧技能后，重跑同步脚本再在插件页重载 `wakita-toolkit-for-dsh`。

## 插件库（市场索引）

本仓库根目录的 `index.json` 是 DSH 插件市场索引（format 1），把仓库添加为市场源后，可在 **Settings → Discover** 里浏览、安装、升级，不用每次手动填本地目录。

推荐的市场源（Git 索引，Host 读取默认分支根目录的 `index.json`）：

```text
git+ssh://git@github.com/AaaAkita/wakita-plugins.git
```

添加方式二选一：

1. DSH 的设置页 → Discover / 插件市场 → 添加索引源，粘贴上面的地址；
2. 写进 profile 的 `cordis.patch.yml`（本仓库当前采用这种方式）：

```yaml
- id: plugin-market
  name: "@deepseek-ai/dsh-plugin-market"
  config:
    indexes:
      - "git+ssh://git@github.com/AaaAkita/wakita-plugins.git"
```

索引里只列 **DSH 能装的 bundle**（`wakita-governance-for-dsh`、`wakita-toolkit-for-dsh`）。ZCode / Codex 插件不是 DSH bundle，装不进来，所以不列——它们在各自宿主里按各自的市场/插件页安装。

维护：改过插件版本或 icon 后重新生成索引并提交（安装源固定到生成时的 HEAD commit，不重跑就装不到新版本）：

```bash
node scripts/build-market-index.mjs      # 默认用当前 HEAD 作为安装 commit
git add index.json && git commit -m "chore(market): 更新插件市场索引"
```

索引格式由 DSH 的 `@deepseek-ai/dsh-plugin-market-index` 校验；图标内联为 data URL（Git 索引不接受相对路径），单个图标上限 32 KiB。

**受限网络**：索引源可以用 `git+ssh`，但市场的安装动作固定用 `git+https` 克隆。如果本机到 github 的 443 不稳定（TLS 被重置/超时），安装会偶发失败；一次性把 https 改走 SSH 即可（本机已完成这一步）：

```powershell
git config --global url."git@github.com:".insteadOf "https://github.com/"
```

## 修改与排障

角色正文、规则、规范、`using-wakita` 由脚本从 `plugins/wakita-governance` 生成；技能产物从 `plugins/wakita-toolkit/skills/` 生成：

```bash
python plugins/wakita-governance-for-dsh/scripts/sync-from-zcode.py
node plugins/wakita-governance-for-dsh/scripts/smoke-test.mjs
python plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py
node plugins/wakita-toolkit-for-dsh/scripts/smoke-test.mjs
```

- 改完生成物后在插件页重载对应插件。
- 运行数据在 `$DSH_HOME/wakita/`，卸载插件不会删除。
- 拦截规则在 `plugins/wakita-governance-for-dsh/data/rules.json`；保护清单在 `$DSH_HOME/wakita/protected.json`。
- 危险命令只匹配已列入规则的文本模式；插件异常时会放行并记录告警。它是额外防线，不能替代 DSH 的权限预设与沙箱。
- 审计日志超过 5 MB 自动轮转为 `audit.log.1`（只保留一份）；日志写入失败静默降级，但规则文件损坏会让插件加载失败，不会静默少规则。
- 提交提醒与关键词提示都是「先 `await next()` 再追加」的协作式监听器：异常只告警，绝不阻断工具调用或步骤；提示以 `notice` 用户消息进入下一步。
