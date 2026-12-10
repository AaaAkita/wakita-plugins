---
name: using-wakita-codex
description: 在 Codex 中使用 Wakita 工作流程、查看有限范围的审计记录、管理保护清单或安装四种角色时使用。
---

# Wakita for Codex 使用说明

## 工作方式

遵循用户、系统、开发者及项目规则。代码任务先找相关规格，按影响范围、熟悉度和风险分级；需要设计时写清目标和约束。遵循当前会话的授权与委派规则，不假定任何特定工具、模型或测试权限。角色不能调用时说明原因并由主智能体处理。

四种角色：探索只读查证，实现按计划修改，审查只读找问题，攻坚只读分析复杂问题。只读角色是指令约束，实际权限取决于父会话；不要声称角色模板保证独立沙箱。可用时给每个子任务明确目标、范围、结果要求；同一阶段优先继续已有子会话。

大模块完成后可使用通用技能库的 `clean-home` 审查。不要擅自创建或修改通用技能库。

## 管理入口

以下示例从仓库根目录执行；插件安装后需使用插件实际安装目录中的同一脚本。先确认当前工作目录和安装来源，不能靠最高版本号猜测正在生效的副本。

```powershell
python plugins/wakita-governance-for-codex/scripts/manage.py roles preview
python plugins/wakita-governance-for-codex/scripts/manage.py roles install
python plugins/wakita-governance-for-codex/scripts/manage.py roles uninstall
python plugins/wakita-governance-for-codex/scripts/manage.py status
python plugins/wakita-governance-for-codex/scripts/manage.py audit --lines 20
python plugins/wakita-governance-for-codex/scripts/manage.py legacy
```

保护或解除保护时，用用户明确指定的文件路径分别执行 `lock` 或 `unlock`；路径相对于当前目录解析。修改前说明目标与结果。旧数据只列举、不自动迁移；用户指定来源后，使用 `migrate`；迁移旧保护清单时还要指定它原来所属的项目根目录。旧日志可能包含敏感命令，迁移前应告知用户。已有目标文件不会自动覆盖。

`status` 不证明钩子运行：需要用户在 Codex 的 `/hooks` 中检查是否启用与信任，或查阅当前产品的等价入口。审计只覆盖被支持并触发钩子的工具，不记录命令正文；文件保护检查只覆盖受支持的补丁，终端写入及其他工具可能绕过。检查异常会告警后放行。所有保护均不能替代沙箱或系统权限。

管理操作的锁只协调本插件自己的进程。异常中断后，先确认没有操作在运行，再人工检查并处理遗留的 `update.lock` 或 `pending-role.json`，不可直接认领未完成的角色文件。已管理角色的旧版本与新模板不同时不会自动覆盖，需人工处理。`roles uninstall` 只展示核对结果，角色文件及登记记录由用户人工处理。合并结果无法确认时只作中性提醒。
