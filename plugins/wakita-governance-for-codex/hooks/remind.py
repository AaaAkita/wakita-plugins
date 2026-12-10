"""提供简短工作提醒，遵循当前会话的规则和权限。"""

import json
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8")
except (AttributeError, ValueError, OSError):
    pass

try:
    json.load(sys.stdin)
    context = ("[wakita] 先查相关规格并按范围和风险分级；需求不清时先澄清。"
               "结论给证据，提交信息用中文；按当前会话规则决定是否委派和验证。"
               "大模块完成后可使用 clean-home 做结构审查。钩子只覆盖部分操作，不能替代权限控制。")
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": context}}, ensure_ascii=False))
except Exception as exc:
    print(json.dumps({"systemMessage": "[wakita-governance-for-codex] 工作提醒失败：" + str(exc)}, ensure_ascii=False))
