# Wakita for Codex 安装与使用

`wakita-governance-for-codex` 是 Codex 专用管控插件；`wakita-governance` 用于 ZCode，`wakita-toolkit` 是两者可共用的领域技能库。三个插件各自安装和启用。

## 第一步：安装插件

在支持本地插件的 Codex 客户端中，添加本仓库作为插件市场，找到并安装 `wakita-governance-for-codex`。如果市场已添加，刷新市场或重新打开客户端后查看。需要领域技能时，再安装 `wakita-toolkit`。

Codex 命令行可用下面的命令添加本仓库市场：

```powershell
codex plugin marketplace add E:\software\wakita-plugins
```

随后在插件管理界面选择插件。在 Codex 命令行中可以输入 `/plugins` 查看插件列表。具体入口和本地钩子支持范围取决于客户端版本。插件随包带有本地钩子，不能因此假定公共插件目录或云端环境支持它。 [官方插件说明](https://developers.openai.com/plugins/build/plugins)

## 第二步：查看和信任钩子

钩子负责在部分操作前检查、操作后留痕，以及提供工作提醒。安装插件后，还需要在 Codex 中查看并信任相关钩子：命令行输入 `/hooks`；桌面版可在设置中的 Hooks 页面或提示区查看。钩子内容更新后可能需要重新信任。 [官方钩子说明](https://learn.chatgpt.com/docs/hooks)

**信任、启用、正在运行是不同状态。** 如果没有看到钩子，先检查插件是否启用、当前客户端是否支持本地钩子，以及是否需要重新打开会话。不要仅凭安装成功或日志文件存在判断检查已生效。

文件保护针对受支持的文件补丁；终端命令和其他工具可能绕过文件保护。危险命令只检查已列入规则的文本模式；钩子异常或无法识别时会告警并放行。它是额外防线，不能代替 Codex 的权限设置。

## 第三步：安装四个角色

插件包含探索、实现、审查、攻坚四个角色的模板。安装插件本身不会把这些角色自动写入你的个人配置。打开仓库终端，先预览：

```powershell
python plugins/wakita-governance-for-codex/scripts/manage.py roles preview
```

确认预览没有冲突后，安装角色：

```powershell
python plugins/wakita-governance-for-codex/scripts/manage.py roles install
```

已有同名角色但未由本插件管理、用户修改过，或角色属于本插件已安装的旧版本时，安装会停止并提示，需要先人工比较处理，不会自动覆盖。角色默认继承会话模型；重新打开会话后，仍要确认当前 Codex 能发现并调度角色。探索、审查、攻坚角色被要求只读，但角色提示本身不能替代主会话的权限控制。

可以直接这样说：

- “请派 Wakita 的探索角色，找出登录流程涉及的文件，先不要修改。”
- “请派 Wakita 的实现角色，按当前方案完成修改。”
- “请派 Wakita 的审查角色检查这次改动，给出文件和行号。”
- “这个故障已经反复出现，请派攻坚角色定位根因，先不要修改。”

是否能实际派发取决于当前会话的设置和限制。看子智能体活动记录确认，不要只凭回答中的称呼判断。 [官方子智能体说明](https://learn.chatgpt.com/docs/agent-configuration/subagents)

准备卸载角色时可运行 `python plugins/wakita-governance-for-codex/scripts/manage.py roles uninstall` 查看登记信息和文件状态。为避免与其他程序同时修改时误删，脚本不会自动删除文件；确认后需手动处理角色文件及安装记录。

## 插件、技能和命令怎么用

**插件**是安装包，里面可以有技能、工具和钩子。**技能**是可重复使用的办事说明：可以在对话里直接说“使用某某技能帮我做这件事”，也可以在命令行输入 `/skills` 选择；输入 `$` 可选技能。Codex 也可能根据任务自动选择技能。 [官方技能说明](https://learn.chatgpt.com/docs/build-skills)

**命令**是客户端的快捷入口。命令行输入 `/` 可查看本版本支持的命令，常用的有 `/plugins`（插件）、`/skills`（技能）、`/hooks`（钩子）、`/status`（会话状态）和 `/subagents`（当前任务的子智能体）。它们与 ZCode 的 `/audit`、`/lock` 是两套入口。

新插件提供管理技能，也可以直接对 Codex 说：

- “使用 Wakita for Codex 查看最近的操作记录。”
- “使用 Wakita for Codex 保护当前项目的配置文件。”
- “使用 Wakita for Codex 查看角色安装状态。”

技能能否被选择取决于插件是否启用和当前会话是否发现它；如果没有出现，先检查插件并重新打开会话。

## 直接管理保护与审计

以下命令在仓库根目录的 PowerShell 中运行。把示例文件换成你要保护的项目文件：

```powershell
python plugins/wakita-governance-for-codex/scripts/manage.py status
python plugins/wakita-governance-for-codex/scripts/manage.py lock .\example.txt
python plugins/wakita-governance-for-codex/scripts/manage.py unlock .\example.txt
python plugins/wakita-governance-for-codex/scripts/manage.py audit --lines 20
```

状态命令会显示数据位置；如果它无法判断钩子是否正在运行，会明确显示未知。新日志只保留有限操作信息，不记录完整命令。没有日志也不能证明钩子没有运行。

管理操作之间使用锁避免互相覆盖；如果程序异常中断，可能留下锁文件或未完成的角色安装记录。此时先按提示检查文件，确认没有其他管理操作正在运行，再人工处理；该锁无法限制插件以外的程序。

## 旧版本数据

旧插件可能把保护清单和日志留在插件缓存中。先列出可找到的旧数据：

```powershell
python plugins/wakita-governance-for-codex/scripts/manage.py legacy
```

脚本不会自动迁移或删除旧数据。需要迁移时，明确指定上一步列出的来源；保护清单还需指定原项目根目录。目标已有数据时脚本会停止，保留旧文件。旧审计日志可能包含完整命令及敏感信息，迁移后会单独保存，不并入新日志。可请 Codex 根据列出的实际路径协助执行迁移。

历史实现的规格保留在 [原 Codex 子智能体规格](specs/codex-subagent-support.md)，当前改造设计见 [Codex 适配改进设计](specs/codex-adaptation-redesign.md)。
