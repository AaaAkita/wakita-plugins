# Wakita for Codex

为本地 Codex 提供工作提醒、有限范围的操作检查、审计和四个可选角色。与 ZCode 的 `wakita-governance` 分开安装，领域技能继续共用 `wakita-toolkit`。

## 使用

安装并启用插件后，在 Codex 的钩子界面查看并信任本插件的钩子。安装插件本身不会安装用户级角色：从仓库根目录执行：

```powershell
python plugins/wakita-governance-for-codex/scripts/manage.py roles preview
python plugins/wakita-governance-for-codex/scripts/manage.py roles install
```

确认没有冲突后重开会话。角色是否可用还取决于 Codex 版本、当前会话的权限和多智能体配置。可直接说“请用 Wakita 探索角色查找登录流程”，再查看实际是否派出了角色；模板中不固定模型。

使用“用 Wakita 查看最近的审计记录”或明确指定 `using-wakita-codex` 技能，可让 Codex 帮你执行管理操作。也可在仓库根目录直接运行：

```powershell
python plugins/wakita-governance-for-codex/scripts/manage.py status
python plugins/wakita-governance-for-codex/scripts/manage.py audit --lines 20
python plugins/wakita-governance-for-codex/scripts/manage.py legacy
```

`lock`、`unlock` 后跟要保护或解除保护的文件路径。`roles uninstall` 列出登记的角色和指纹核对结果，由用户确认后手动处理；为避免误删并发修改的内容，它不会自动删除角色文件或登记记录。若发现冲突，请先比较现有文件；程序不会覆盖未登记或用户修改过的文件。已登记的旧版本与新模板不同时也需人工比较和处理。

同一时间只允许一个本插件管理命令修改本地状态；这不能阻止其他程序绕开该机制直接改文件。操作异常中断时可能留下 `update.lock` 或 `pending-role.json`；请先确认没有其他管理操作正在运行，再检查角色文件及登记记录，手动处理后移除对应遗留文件。不要凭待处理记录直接认定文件归本插件所有。

## 能力边界

文件保护仅检查受支持的文件补丁；通过终端和其他工具写入可能绕过。危险命令规则只匹配有限模式，不是通用安全防护。检查错误、信任缺失、钩子未加载或未覆盖的调用可能放行；它们不能替代 Codex 沙箱与权限管理。

审计仅记录已触发钩子的操作类型、时间和会话标识，不保存命令和补丁正文。记录存在不代表所有操作都被记录。提交信息提醒仅识别直接带 `-m` 的提交；在主分支检测到合并命令而不能确认结果时，仅提醒用户在成功后复盘。

## 旧数据

数据放在用户 Codex 目录的 `wakita-governance-for-codex` 子目录。`legacy` 只列出旧插件缓存中的清单与日志，不自动迁移。用户选定旧文件后使用 `migrate`：旧清单还需指定 `--project-root`，以便把原有相对路径还原成正确路径。新位置已有数据时不会覆盖。旧日志单独保存为 `legacy-audit.log`，可能包含敏感命令，请谨慎处理；原文件保留。
