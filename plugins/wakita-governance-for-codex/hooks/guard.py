"""检查 Codex 提交的终端命令与文件补丁；异常时告警并放行。"""

import json
import re
import sys
from common import normalized_path, read_protected, stdout_utf8

stdout_utf8()

RULES = [
    (r"\brm\s+-[a-z]*r[a-z]*f?\s+/(?:\s|$|\*)", "禁止递归删除根目录"),
    (r"\brm\s+-[a-z]*r[a-z]*f?\s+~(?:\s|$|/)", "禁止递归删除用户目录"),
    (r"\brm\s+-[a-z]*r[a-z]*f?\s+[a-z]:\\(?:\s|$)", "禁止递归删除盘符根目录"),
    (r"\bgit\s+push\b(?=[^\n;&|]*(?:--force-with-lease|--force|-f)(?:[=\s]|$))(?=[^\n;&|]*\b(?:main|master)\b)[^\n;&|]*", "禁止强制推送主分支"),
    (r"\bgit\s+reset\s+--hard\s*(?:$|&&|\||;)", "禁止没有目标的硬重置"),
    (r"\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b|\bTRUNCATE\s+TABLE\b", "禁止危险数据库操作"),
    (r"\bchmod\s+-R\s+777\s+/(?:\s|$)|\bmkfs\b|\bdd\s+if=.*of=/dev/|:\(\)\{\s*:\|:\s*&\s*\};\s*:", "禁止危险系统操作"),
]


def patch_paths(command):
    lines = command.splitlines()
    if not lines or lines[0].strip() != "*** Begin Patch" or lines[-1].strip() != "*** End Patch":
        raise ValueError("无法识别文件补丁格式")
    paths = []
    for line in lines[1:-1]:
        for prefix in ("*** Add File: ", "*** Update File: ", "*** Delete File: ", "*** Move to: "):
            if line.startswith(prefix):
                path = line[len(prefix):].strip()
                if not path:
                    raise ValueError("文件补丁缺少路径")
                paths.append(path)
                break
        else:
            if line.startswith("*** ") and not line.startswith(("*** End of File",)):
                raise ValueError("文件补丁含未知操作")
    if not paths:
        raise ValueError("文件补丁没有可识别的路径")
    return paths


def output(obj):
    print(json.dumps(obj, ensure_ascii=False))


def main():
    event = json.load(sys.stdin)
    tool = event.get("tool_name")
    command = event.get("tool_input", {}).get("command", "")
    if not isinstance(command, str):
        raise ValueError("工具输入不是文本")
    reason = None
    if tool == "Bash":
        reason = next((msg for pattern, msg in RULES if re.search(pattern, command, re.I)), None)
    elif tool == "apply_patch":
        protected = {normalized_path(p, event.get("cwd") or ".") for p in read_protected()}
        for path in patch_paths(command):
            if normalized_path(path, event.get("cwd") or ".") in protected:
                reason = "该文件已加入 Wakita 保护清单：" + path
                break
    if reason:
        output({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason}})


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        output({"systemMessage": "[wakita-governance-for-codex] 检查失败，本次操作已放行，保护状态未知：" + str(exc)})
