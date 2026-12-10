#!/usr/bin/env python3
"""从主仓库的 wakita-governance（ZCode 版）同步内容到 wakita-governance-for-dsh。

同步内容：
  1. 4 个角色模板 -> roles/*.md
     - 去掉 ZCode frontmatter；
     - 工具名替换为 DSH 工具名（read/write/edit/glob/grep/shell/todo_write）。
  2. hooks/rules.py 的危险命令/保护清单 -> data/rules.json
  3. hooks/wakita-userpromptsubmit.py 的工作规范与关键词提示 -> data/prompt.json
     - 工作规范里的 ZCode 专有词改成 DSH 措辞。
  4. skills/using-wakita/SKILL.md
     - 把 EnterPlanMode / SendMessage+agentId / ~/.zcode 等改成 DSH 等价物；
     - 改写「子智能体调用」与「模型切换/DSH 环境」两段。
  5. assets/icon.png -> icon.png

用法（在仓库根目录或任意目录）：
  python plugins/wakita-governance-for-dsh/scripts/sync-from-zcode.py
环境变量：
  WAKITA_GOVERNANCE_DIR  源目录，默认 <repo>/plugins/wakita-governance
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import shutil
import sys
from pathlib import Path

# Windows 控制台默认本地代码页（GBK），中文日志会乱码；显式统一成 UTF-8。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError, OSError):
        pass

PLUGIN = Path(__file__).resolve().parent.parent
REPO = PLUGIN.parent.parent
SRC = Path(os.environ.get("WAKITA_GOVERNANCE_DIR", REPO / "plugins" / "wakita-governance")).resolve()

ROLES_DIR = PLUGIN / "roles"
DATA_DIR = PLUGIN / "data"
SKILL_DIR = PLUGIN / "skills" / "using-wakita"


def die(msg: str) -> None:
    print(f"[sync] ERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def load_module(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        die(f"无法加载模块: {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module


def replace_exact(text: str, old: str, new: str) -> str:
    if old not in text:
        die(f"未命中预期文本，源文件结构可能已变化：{old[:80]!r}")
    return text.replace(old, new, 1)


# ---------------------------------------------------------------- roles

TOOL_TOKEN = {
    "Read": "read",
    "Write": "write",
    "Edit": "edit",
    "Glob": "glob",
    "Grep": "grep",
    "TodoWrite": "todo_write",
    "Bash": "shell（pwsh 或 bash）",
}
TOOL_PHRASE = re.compile(
    r"\b(?:Read|Write|Edit|Glob|Grep|TodoWrite|Bash)"
    r"(?:/(?:Read|Write|Edit|Glob|Grep|TodoWrite|Bash))+\b"
)
TOOL_WORD = [
    (r"\bTodoWrite\b", "todo_write"),
    (r"\bGlob\b", "glob"),
    (r"\bGrep\b", "grep"),
    (r"\bRead\b", "read"),
    (r"\bEdit\b", "edit"),
    (r"\bWrite\b", "write"),
    (r"\bBash\b", "shell（pwsh 或 bash）"),
]


ROLE_NAME_TO_TOOL = {
    "wakita-scout": "wakita_scout",
    "wakita-builder": "wakita_builder",
    "wakita-auditor": "wakita_auditor",
    "wakita-ace": "wakita_ace",
}


def use_tool_names(text: str) -> str:
    """把 ZCode 角色名（连字符）换成 DSH 实际可调用的工具名（下划线）。"""
    for role, tool in ROLE_NAME_TO_TOOL.items():
        text = text.replace(role, tool)
    return text


def localize_tools(text: str) -> str:
    text = TOOL_PHRASE.sub(
        lambda m: " / ".join(TOOL_TOKEN[token] for token in m.group(0).split("/")),
        text,
    )
    for pattern, replacement in TOOL_WORD:
        text = re.sub(pattern, replacement, text)
    return use_tool_names(text)


def sync_roles() -> list[tuple[str, str]]:
    src_dir = SRC / "templates" / "agents"
    if not src_dir.is_dir():
        die(f"找不到角色模板: {src_dir}")

    # 先全部读入并校验，再替换目录，避免源模板不全时先清空旧角色。
    templates = sorted(src_dir.glob("wakita-*.md"))
    if len(templates) != 4:
        die(f"角色模板应有 4 个，实际 {len(templates)} 个")
    rendered = []
    for md in templates:
        text = md.read_text(encoding="utf-8")
        fm = re.match(r"^---\r?\n.*?\r?\n---\r?\n?", text, re.S)
        body = text[fm.end():] if fm else text
        body = localize_tools(body)
        assert_no_leftovers(f"roles/{md.stem}", body)
        role_name = md.stem.removeprefix("wakita-")
        role_source = f"{role_name} 角色"
        header = (
            "<!-- 由 plugins/wakita-governance-for-dsh/scripts/sync-from-zcode.py 从 "
            f"plugins/wakita-governance/templates/agents/ 下的{role_source}模板生成；DSH 下工具名已本地化。 -->\n\n"
        )
        rendered.append((role_name, header + body))

    print(f"[sync] roles: {len(rendered)}")
    return rendered


def write_outputs(rendered: list[tuple[str, str]], data: dict[str, object], skill_text: str) -> None:
    """所有内容先构建并校验，最后统一写盘；中途失败不会留下半套新文件。"""
    ROLES_DIR.mkdir(parents=True, exist_ok=True)
    for role_name, content in rendered:
        (ROLES_DIR / f"{role_name}.md").write_text(content, encoding="utf-8")

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    for name, payload in data.items():
        (DATA_DIR / name).write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )

    SKILL_DIR.mkdir(parents=True, exist_ok=True)
    (SKILL_DIR / "SKILL.md").write_text(skill_text, encoding="utf-8")


# ---------------------------------------------------------------- data

def build_data() -> dict[str, object]:
    rules = load_module(SRC / "hooks" / "rules.py", "wakita_rules")
    rules_json = {
        "dangerousCommands": [[pattern, reason] for pattern, reason in rules.DANGEROUS_COMMANDS],
        "defaultProtectedFiles": list(rules.DEFAULT_PROTECTED_FILES),
        "protectedFileMsg": rules.PROTECTED_FILE_MSG,
    }
    if len(rules_json["dangerousCommands"]) != 14:
        die(f"危险命令规则应为 14 条，实际 {len(rules_json['dangerousCommands'])} 条")

    prompt = load_module(
        SRC / "hooks" / "wakita-userpromptsubmit.py",
        "wakita_prompt",
    )
    norms = prompt._NORMS
    norms = replace_exact(norms, "Plan 用 EnterPlanMode 制定", "Plan 用 DSH Plan 模式制定")
    norms = replace_exact(norms, "用 SendMessage + 原 agentId 延续", "用 send_message + 原子代理名延续")
    norms = use_tool_names(norms)
    assert_no_leftovers("data/prompt.json", norms)

    prompt_json = {
        "norms": norms,
        "hints": [
            {
                "id": "packaging",
                "keywords": list(prompt._PACK_KEYWORDS),
                "text": prompt._PACK_HINT,
            },
            {
                "id": "clean-home",
                "keywords": list(prompt._REVIEW_KEYWORDS),
                "text": prompt._REVIEW_HINT,
            },
        ],
    }
    print(f"[sync] rules.json: {len(rules_json['dangerousCommands'])} 条危险命令")
    print(f"[sync] prompt.json: {len(prompt_json['hints'])} 组关键词提示")
    return {"rules.json": rules_json, "prompt.json": prompt_json}

# ---------------------------------------------------------------- using-wakita

SUBAGENT_SECTION = """## 子智能体调用

DSH 里四个角色是四个工具（spawn 子代理，各自带独立 preset）：

```text
wakita_scout    { description, prompt }   # 只读探索，输出带文件:行号的报告
wakita_builder  { description, prompt }   # 按 Plan 实现 + 自验证
wakita_auditor  { description, prompt }   # 代码审查，对照项目规范
wakita_ace      { description, prompt }   # 攻坚：现象+已尝试+证据，输出根因+最小变更方案
```

派发时必须给全以下字段，缺项视为派发无效（子智能体有权直接回 failed）：

- **审查/探索范围**：文件白名单（逐个列出路径）。清单外文件不读；确需扩展先回传报告，由 MasterAgent 决定是否补派。
- **规范来源**：AGENTS.md / pyproject.toml / 架构文档的具体路径，或写明"无规范文件"。
- **重点方向**：最多 5 条，每条一句。不要写需要查第三方库内部实现才能回答的问题——这类问题在模板里会被降级为 `待查（需外部确认）`。
- **边界提醒**：明确写出依赖目录禁区与读取预算（子智能体模板已内置，此处复述关键数字）。

调用示例：`wakita_scout(description="探索 cookie 处理链路", prompt="范围：src/a.py…；规范来源：AGENTS.md；重点：…；边界：工具调用 ≤ 40，禁止进入 .venv/node_modules")`。

"""

DSH_ENV_SECTION = """## 模型切换（DSH）

四个角色 preset 随 `wakita-governance-for-dsh` 插件安装，**不需要生成任何用户级 agent 文件**。

- 想换某个角色的模型/思考强度：改插件 `cordis.patch.yml` 里对应委派工具行的 `agentOptions`（`provider` / `model` / `reasoningEffort`），或删掉该字段让子代理继承父会话路由。
- 想换推理强度：在 DSH 的 Agent 设置里改父会话模型即可；子代理未显式配置时跟随父会话。
- 角色工具名固定：`wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace`。

## DSH 环境

本工作流运行在 **DSH**（DeepSeek Harness）上，与旧宿主的差异只在传输层，分级与调度流程不变：

1. **角色调遣**：用 `wakita_scout` / `wakita_builder` / `wakita_auditor` / `wakita_ace` 四个工具（spawn 子代理，各自独立 preset）。
2. **子会话延续**：用 `send_message` 带原子代理名继续对话。
3. **命令**：`/audit`（审计日志）与 `/lock`（保护清单）是 DSH 原生斜杠命令，由插件注册；角色随插件安装，不再需要生成命令。
4. **拦截与留痕**：危险命令拦截、写操作审计由 Host 插件实现（`tools.guard` + `tools/result`），运行数据在 `$DSH_HOME/wakita/`。
5. **Plan**：DSH 用 Plan 模式（`/plan` 或 `exit_plan_mode`）。
6. **工具名**：Windows 上是 `pwsh` 而不是 `bash`；读写文件用 `read` / `write` / `edit`。
7. **领域技能**：`brainstorm`、`clean-home` 等 39 个技能来自 `wakita-toolkit`，需要单独的 DSH 版 toolkit；`wakita-governance-for-dsh` 本身不含这些技能。

"""

USING_WAKITA_REPLACEMENTS: list[tuple[str, str]] = [
    (
        "**两条线**：spec（`docs/specs/`，留档） + plan（EnterPlanMode，一次性执行文件）。",
        "**两条线**：spec（`docs/specs/`，留档） + plan（DSH Plan 模式，一次性执行文件）。",
    ),
    (
        "  → Plan：大任务必走 EnterPlanMode，中任务可选，小任务不走",
        "  → Plan：大任务必走 DSH Plan 模式（`/plan`），中任务可选，小任务不走",
    ),
    ("## 第五步：Plan（EnterPlanMode）", "## 第五步：Plan（DSH Plan 模式）"),
    (
        "| **小** | MasterAgent直接 Read/Edit/Write → 自检。触发高风险集合 → 至少过 auditor |",
        "| **小** | MasterAgent 直接 read/edit/write → 自检。触发高风险集合 → 至少过 auditor |",
    ),
    (
        "- ZCode 用 `SendMessage` 带原 `agentId` 继续。\n"
        "- 主智能体在调度后**必须记下每个子智能体的 `agentId`**（记在阶段性总结或 Plan 里），下次追加指令、补充证据、追问结论时直接复用。",
        "- DSH 用 `send_message` 带原**子代理名**继续（工具返回 `started subagent <name>`，名字如 `agent-1`）。\n"
        "- 主智能体在调度后**必须记下每个子智能体的名字**（记在阶段性总结或 Plan 里），下次追加指令、补充证据、追问结论时直接复用。",
    ),
    (
        "  2. 原子会话不可用（会话被清理、agent 文件被删除或重生成）",
        "  2. 原子会话不可用（会话被清理、子代理已结束且无法恢复）",
    ),
    (
        "4. **大任务走 Plan**。不跳 EnterPlanMode。",
        "4. **大任务走 Plan**。不跳 DSH Plan 模式。",
    ),
    (
        "10. **同阶段复用子会话**：同一任务/阶段/角色必须用 `SendMessage` + 原 `agentId` 延续，禁止无理由新开；新开需说明原因（贵模型重开会丢失缓存，成本高）。",
        "10. **同阶段复用子会话**：同一任务/阶段/角色必须用 `send_message` + 原子代理名延续，禁止无理由新开；新开需说明原因（贵模型重开会丢失缓存，成本高）。",
    ),
]

FORBIDDEN_IN_SKILL = [
    "EnterPlanMode",
    "SendMessage",
    "agentId",
    "~/.zcode",
    "/subagent-create",
    "Read/Edit/Write",
    "Read/Write/Edit",
    "TodoWrite",
]
# 生成物统一禁用表：裸 ZCode 工具名与旧角色名（连字符）都不允许出现。
FORBIDDEN_TOOL_WORDS = [
    r"\bRead\b",
    r"\bWrite\b",
    r"\bEdit\b",
    r"\bGlob\b",
    r"\bGrep\b",
    r"\bBash\b",
    r"\bTodoWrite\b",
    r"wakita-scout",
    r"wakita-builder",
    r"wakita-auditor",
    r"wakita-ace",
]
# 允许例外：说明性文字里出现的「旧宿主」措辞不影响调用，这里只拦工具名与角色名。


def assert_no_leftovers(label: str, text: str, extra: list[str] | None = None) -> None:
    leftovers = [term for term in FORBIDDEN_IN_SKILL + (extra or []) if term in text]
    for pattern in FORBIDDEN_TOOL_WORDS:
        if re.search(pattern, text):
            leftovers.append(pattern)
    if leftovers:
        die(f"{label} 仍有 ZCode 专有词残留: {sorted(set(leftovers))}")


def sync_using_wakita() -> str:
    src = SRC / "skills" / "using-wakita" / "SKILL.md"
    if not src.is_file():
        die(f"找不到 using-wakita: {src}")
    text = src.read_text(encoding="utf-8")

    # 1) 替换「子智能体调用」整段（从标题到「子会话延续」前）
    start = text.find("## 子智能体调用")
    end = text.find("### 子会话延续（强制）")
    if start == -1 or end == -1 or end < start:
        die("using-wakita: 找不到「子智能体调用 / 子会话延续」段落")
    text = text[:start] + SUBAGENT_SECTION + text[end:]

    # 2) 逐条替换其余 ZCode 专有措辞
    for old, new in USING_WAKITA_REPLACEMENTS:
        text = replace_exact(text, old, new)

    # 3) 角色名与裸工具名本地化
    text = localize_tools(text)

    # 4) 替换「模型切换」到「验证工具」之间为 DSH 环境段
    start = text.find("## 模型切换")
    end = text.find("## 验证工具")
    if start == -1 or end == -1 or end < start:
        die("using-wakita: 找不到「模型切换 / 验证工具」段落")
    text = text[:start] + DSH_ENV_SECTION + text[end:]

    # 5) 断言没有 ZCode 专有词残留
    assert_no_leftovers("using-wakita", text)

    print("[sync] using-wakita: 已改写并校验")
    return text

# ---------------------------------------------------------------- icon

def sync_icon() -> None:
    src = SRC / "assets" / "icon.png"
    if not src.is_file():
        die(f"找不到图标: {src}")
    shutil.copyfile(src, PLUGIN / "icon.png")
    print(f"[sync] icon -> icon.png ({src.stat().st_size} bytes)")


def main() -> None:
    if not SRC.is_dir():
        die(f"源目录不存在: {SRC}")
    print(f"[sync] 源: {SRC}")
    print(f"[sync] 目标: {PLUGIN}")
    # 先全部构建并校验，再统一写盘。
    rendered_roles = sync_roles()
    data = build_data()
    skill_text = sync_using_wakita()
    write_outputs(rendered_roles, data, skill_text)
    sync_icon()
    print("[sync] 完成")


if __name__ == "__main__":
    main()
