---
description: 临时将文件加入 wakita 保护清单，禁止后续修改/删除
---

# /lock

将指定文件加入 wakita-governance 的保护清单。加入后，PreToolUse hook 会拦截对该文件的 Edit/Write 操作。

## 用法

```
/lock <文件路径>
```

## 实现

调用 rules.py 的 add_protected_file 函数追加保护项：

```bash
python -c "import sys; sys.path.insert(0, '${CLAUDE_PLUGIN_ROOT}/hooks'); from rules import add_protected_file; print('已加锁' if add_protected_file('$1') else '该文件已在保护清单中')"
```

将 `$1` 替换为用户传入的文件路径。

## 说明

- 保护清单存储在 `hooks/rules.protected.json`（被 .gitignore 排除，仅本地生效）。
- **v2.9.0 起默认保护清单为空**（`rules.py` 的 `DEFAULT_PROTECTED_FILES = []`）。此前默认拦截的 `.env` / `.env.local` / `.env.production` / `package-lock.json` / `yarn.lock` / `pnpm-lock.yaml` / `.git/config` / `.git/HEAD` / `.gitignore` 已全部解除——这些文件由 git 历史与 mimosa 安全扫描覆盖，hook 层重复拦截会挡住正常运维。
- 保护能力保留：用 `/lock <路径>` 显式加锁，写入 `rules.protected.json` 后由 `load_protected_files()` 合并生效。
- 解锁需手动编辑 `rules.protected.json` 删除对应条目。

## 示例

```
/lock src/database/init.sql
```

执行后返回"已加锁"，之后任何 Edit/Write 该文件的操作都会被 PreToolUse 拦截。
