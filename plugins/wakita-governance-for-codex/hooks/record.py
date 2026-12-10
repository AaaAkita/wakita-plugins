"""记录受支持工具的元信息，不保存命令或补丁正文。"""

from datetime import datetime, timezone
import json
import re
import subprocess
import sys
from common import audit_file, data_dir, stdout_utf8

stdout_utf8()


def main():
    event = json.load(sys.stdin)
    tool = event.get("tool_name")
    command = event.get("tool_input", {}).get("command", "")
    if tool not in ("Bash", "apply_patch") or not isinstance(command, str):
        return
    data_dir().mkdir(parents=True, exist_ok=True)
    record = {"time": datetime.now(timezone.utc).isoformat(), "tool": tool, "session_id": event.get("session_id"), "tool_use_id": event.get("tool_use_id")}
    with audit_file().open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(record, ensure_ascii=False) + "\n")
    messages = []
    if tool == "Bash" and re.search(r"\bgit\s+commit\b", command, re.I):
        match = re.search(r"(?:^|\s)-m\s+(?:\"([^\"]*)\"|'([^']*)'|(\S+))", command)
        if match and not re.search(r"[\u3400-\u9fff]", next((x for x in match.groups() if x is not None), "")):
            messages.append("[wakita] 提交信息未检测到中文，请检查提交规范。")
    if tool == "Bash" and re.search(r"\bgit\s+merge\b", command, re.I):
        # 只在返回值和当前分支都能确认时提醒，避免把失败的合并当成成功。
        response = event.get("tool_response")
        exit_code = response.get("exit_code") if isinstance(response, dict) else None
        if exit_code == 0 or not isinstance(response, dict):
            result = subprocess.run(["git", "branch", "--show-current"], cwd=event.get("cwd") or None, capture_output=True, text=True, timeout=5, check=False)
            if result.returncode == 0 and result.stdout.strip() in ("main", "master"):
                if exit_code == 0:
                    messages.append("[wakita] 主分支发生合并，请检查变更中是否有值得沉淀的通用经验。")
                else:
                    messages.append("[wakita] 检测到主分支上的合并命令；结果未知，如合并成功请检查可沉淀的通用经验。")
    if messages:
        print(json.dumps({"systemMessage": "\n".join(messages)}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(json.dumps({"systemMessage": "[wakita-governance-for-codex] 操作记录或提醒失败：" + str(exc)}, ensure_ascii=False))
