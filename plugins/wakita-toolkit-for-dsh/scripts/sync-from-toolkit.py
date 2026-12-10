#!/usr/bin/env python3
"""从 plugins/wakita-toolkit/skills/ 生成 wakita-toolkit-for-dsh 的技能产物。

生成内容：
  1. skills/<name>/...      39 个技能目录整目录复制（含 references/scripts/assets/agents 资源）；
  2. frontmatter 里的 when_to_use: 改成 DSH 认的 whenToUse:（值/折叠块风格原样保留）；
  3. plugin-creator -> zcode-plugin-creator：目录改名、frontmatter name 改名、
     description 首句加「仅用于 ZCode 宿主」限定、正文加平台提示；
  4. data/manifest.json     每个技能的源路径、文件数、SKILL.md 的 sha256，供冒烟测试与漂移检查。

用法（在仓库根目录或任意目录）：
  python plugins/wakita-toolkit-for-dsh/scripts/sync-from-toolkit.py
环境变量：
  WAKITA_TOOLKIT_DIR  源目录，默认 <repo>/plugins/wakita-toolkit

约定：先全部在内存里构建并校验，再统一写盘；中途失败不会留下半套产物。
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

# Windows 控制台默认本地代码页（GBK），中文日志会乱码；显式统一成 UTF-8。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError, OSError):
        pass

PLUGIN = Path(__file__).resolve().parent.parent
REPO = PLUGIN.parent.parent
SRC = Path(os.environ.get("WAKITA_TOOLKIT_DIR", REPO / "plugins" / "wakita-toolkit")).resolve()
SRC_SKILLS = SRC / "skills"
SKILLS_DIR = PLUGIN / "skills"
DATA_DIR = PLUGIN / "data"
MANIFEST = DATA_DIR / "manifest.json"

# 数量基线：源仓库当前实际状态（39 个技能 / 15 个 when_to_use / 11 个带资源技能共 32 个资源文件）。
# 说明：设计稿里写的是「13 个带资源技能、33 个文件」，实测扫盘为 11 / 32，
# 这里以实际产物为准；源头增减资源时同步改这两个常量，脚本会立刻报错提醒。
EXPECTED_SKILLS = 39
EXPECTED_WHEN_TO_USE = 15
EXPECTED_RESOURCE_SKILLS = 11
EXPECTED_RESOURCE_FILES = 32

# 改名表：源目录名 -> 产物目录名。plugin-creator 绑定 ZCode 插件协议，改名后保留。
RENAME = {"plugin-creator": "zcode-plugin-creator"}

DESCRIPTION_PREFIX = (
    "仅用于 ZCode 宿主（本仓库 ZCode 插件开发）；DSH 插件开发请用内置 dsh-doc / official-plugins 技能。"
)

PLATFORM_NOTE_HEADING = "# Plugin Creator"
PLATFORM_NOTE_LINES = [
    "> **平台限定**：本技能只服务 **ZCode** 宿主插件（`.claude-plugin/plugin.json` + marketplace 协议）。",
    "> DSH（DeepSeek Harness）插件不是这个模型：DSH 用 `package.json` + `cordis.patch.yml` 声明进程内 Host 插件。",
    "> 在 DSH 里开发 DSH 插件请改用内置 `dsh-doc` / `official-plugins` 技能，不要套用本文的目录结构、manifest 字段与安装流程。",
]
PLATFORM_NOTE_ANCHOR = re.compile(rf"^{re.escape(PLATFORM_NOTE_HEADING)}[ \t]*(?P<nl>\r?\n)", re.M)

# 产物禁用词：除 zcode-plugin-creator 外，39 个技能正文/资源里不得出现宿主专有词。
FORBIDDEN_TERMS = ["ZCode", "Codex", "marketplace.json", "zcode plugin", "plugin.json"]

# 拆成 开标记换行 / frontmatter 内容 / 闭标记前换行 / 闭标记尾部 四段，改写后原样拼回。
# 注意：SKILL.md 用文本模式读取，Python 会把 CRLF 归一成 LF，所以产物行尾统一是 LF
# （仓库 core.autocrlf 也会把文本文件入库为 LF）；资源文件走字节复制，逐字节保真。
FRONTMATTER_RE = re.compile(
    r"\A---(?P<open>\r?\n)(?P<fm>.*?)(?P<close>\r?\n)---(?P<tail>[ \t]*(?:\r?\n|\Z))", re.S
)
WHEN_TO_USE_LINE = re.compile(r"^when_to_use:", re.M)
WHEN_TO_USE_PRODUCT_LINE = re.compile(r"^whenToUse:", re.M)
NAME_LINE = re.compile(r"^name:[ \t]*(.+)$", re.M)
DESCRIPTION_LINE = re.compile(r"^description:[ \t]*(.*)$", re.M)


def die(msg: str) -> None:
    print(f"[sync] ERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def relative_source(path: Path) -> str:
    """源路径统一用仓库相对 POSIX 形式写进 manifest，避免 Windows 反斜杠污染产物。"""
    try:
        return path.relative_to(REPO).as_posix()
    except ValueError:
        return path.as_posix()


def split_frontmatter(text: str) -> tuple[str, str, str, str, str]:
    """返回 (开标记换行, frontmatter 内容, 闭标记前换行, 闭标记尾部, 正文)。没有 frontmatter 时抛错。"""
    match = FRONTMATTER_RE.match(text)
    if not match:
        raise ValueError("缺少 frontmatter（文件开头不是 --- 包裹的 YAML 块）")
    return (
        match.group("open"),
        match.group("fm"),
        match.group("close"),
        match.group("tail"),
        text[match.end() :],
    )


def rewrite_frontmatter(fm: str, source_name: str, target_name: str) -> tuple[str, int]:
    """改写 frontmatter 块：when_to_use -> whenToUse；改名时同时改 name 与 description。

    返回值第二个是「改写后 frontmatter 里 whenToUse 的行数」，直接统计产物而不是统计替换次数，
    避免某个技能写了空值或多行 when_to_use 时统计口径失真。
    """
    fm = WHEN_TO_USE_LINE.sub("whenToUse:", fm)

    name_match = NAME_LINE.search(fm)
    if not name_match:
        die(f"{source_name}: frontmatter 缺少 name 行")
    current_name = name_match.group(1).strip()
    if source_name == target_name:
        if current_name != target_name:
            die(f"{source_name}: frontmatter 的 name（{current_name}）与目录名不一致，源文件结构可能已变化")
        return fm, len(WHEN_TO_USE_PRODUCT_LINE.findall(fm))

    if current_name != source_name:
        die(f"{source_name}: frontmatter 的 name 不是 {source_name}，无法安全改名")
    fm = fm[: name_match.start(1)] + target_name + fm[name_match.end(1) :]

    description_match = DESCRIPTION_LINE.search(fm)
    if not description_match:
        die(f"{source_name}: frontmatter 缺少 description 行")
    if description_match.group(1).strip() in {">", "|", ">-", "|-", ">+", "|+"}:
        die(f"{source_name}: description 已是块风格，平台限定前缀需人工处理")
    # 前缀是「插入」不是「替换」：原 description 里的用途与触发词必须留住。
    fm = fm[: description_match.start(1)] + DESCRIPTION_PREFIX + fm[description_match.start(1) :]
    return fm, len(WHEN_TO_USE_PRODUCT_LINE.findall(fm))


def insert_platform_note(body: str, source_name: str) -> str:
    """在正文「# Plugin Creator」标题后插入平台限定说明，换行风格跟随源文件。"""
    match = PLATFORM_NOTE_ANCHOR.search(body)
    if not match:
        die(f"{source_name}: 正文里找不到「{PLATFORM_NOTE_HEADING}」标题，无法插入平台限定说明")
    nl = match.group("nl")
    note = nl.join([PLATFORM_NOTE_HEADING, ""] + PLATFORM_NOTE_LINES) + nl
    return body[: match.start()] + note + body[match.end() :]


def transform_skill_md(text: str, source_name: str, target_name: str) -> tuple[str, int]:
    """返回 (改写后的 SKILL.md 全文, 本次改掉的 when_to_use 行数)。"""
    open_nl, fm, close_nl, tail, body = split_frontmatter(text)
    new_fm, replacements = rewrite_frontmatter(fm, source_name, target_name)

    if source_name != target_name:
        body = insert_platform_note(body, source_name)

    return f"---{open_nl}{new_fm}{close_nl}---{tail}{body}", replacements


def build() -> tuple[dict[str, list[tuple[str, bytes]]], dict[str, object]]:
    """在内存里构建全部产物并校验，不碰磁盘。"""
    if not SRC_SKILLS.is_dir():
        die(f"源技能目录不存在: {SRC_SKILLS}")

    source_dirs = sorted((p for p in SRC_SKILLS.iterdir() if p.is_dir()), key=lambda p: p.name)
    if len(source_dirs) != EXPECTED_SKILLS:
        die(f"源技能应为 {EXPECTED_SKILLS} 个，实际 {len(source_dirs)} 个")

    built: dict[str, list[tuple[str, bytes]]] = {}
    manifest_skills: list[dict[str, object]] = []
    when_to_use_count = 0
    resource_skill_count = 0
    resource_file_count = 0

    for source_dir in source_dirs:
        source_name = source_dir.name
        target_name = RENAME.get(source_name, source_name)
        skill_md = source_dir / "SKILL.md"
        if not skill_md.is_file():
            die(f"{source_name}: 缺少 SKILL.md")
        if target_name in built:
            die(f"产物技能名冲突: {target_name}")

        try:
            text = skill_md.read_text(encoding="utf-8")
            new_text, replacements = transform_skill_md(text, source_name, target_name)
        except ValueError as error:
            die(f"{source_name}: {error}")

        if replacements:
            when_to_use_count += 1

        payload = new_text.encode("utf-8")
        files: list[tuple[str, bytes]] = [("SKILL.md", payload)]
        # 资源整目录复制：正文里的 scripts/… references/… 引用必须能按路径读到。
        for path in sorted(source_dir.rglob("*")):
            if path.is_file() and path != skill_md:
                files.append((path.relative_to(source_dir).as_posix(), path.read_bytes()))

        resources = len(files) - 1
        if resources > 0:
            resource_skill_count += 1
            resource_file_count += resources

        built[target_name] = files
        manifest_skills.append(
            {
                "name": target_name,
                "source": relative_source(source_dir),
                "files": len(files),
                "sha256": sha256_hex(payload),
                "renamedFrom": source_name if source_name != target_name else None,
            }
        )

    manifest_skills.sort(key=lambda item: str(item["name"]))
    check_products(built, when_to_use_count, resource_skill_count, resource_file_count)

    manifest = {
        "skills": manifest_skills,
        "generatedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    }
    print(f"[sync] 技能: {len(built)} 个")
    print(f"[sync] whenToUse: {when_to_use_count} 个")
    print(f"[sync] 带资源技能: {resource_skill_count} 个，资源文件: {resource_file_count} 个")
    return built, manifest


def check_products(
    built: dict[str, list[tuple[str, bytes]]],
    when_to_use_count: int,
    resource_skill_count: int,
    resource_file_count: int,
) -> None:
    """产物自检：数量基线、key 改名完整性、宿主专有词残留。任一不满足直接退出。"""
    if len(built) != EXPECTED_SKILLS:
        die(f"产物技能应为 {EXPECTED_SKILLS} 个，实际 {len(built)} 个")
    if when_to_use_count != EXPECTED_WHEN_TO_USE:
        die(f"whenToUse 技能应为 {EXPECTED_WHEN_TO_USE} 个，实际 {when_to_use_count} 个")
    if resource_skill_count != EXPECTED_RESOURCE_SKILLS:
        die(f"带资源技能应为 {EXPECTED_RESOURCE_SKILLS} 个，实际 {resource_skill_count} 个")
    if resource_file_count != EXPECTED_RESOURCE_FILES:
        die(f"资源文件应为 {EXPECTED_RESOURCE_FILES} 个，实际 {resource_file_count} 个")

    if "plugin-creator" in built:
        die("产物里不应再有 plugin-creator（应改名为 zcode-plugin-creator）")

    for name, files in built.items():
        for relative, payload in files:
            text = payload.decode("utf-8", errors="replace")
            if WHEN_TO_USE_LINE.search(text):
                die(f"{name}/{relative}: 仍有 when_to_use: 行（DSH 会静默丢弃）")
            if name == "zcode-plugin-creator":
                continue
            hits = [term for term in FORBIDDEN_TERMS if term in text]
            if hits:
                die(f"{name}/{relative}: 残留宿主专有词 {sorted(hits)}")


def keep_generated_at_if_unchanged(manifest: dict[str, object]) -> None:
    """产物完全没变时沿用旧的 generatedAt，让重复运行得到字节一致的 manifest（便于幂等校验）。"""
    if not MANIFEST.is_file():
        return
    try:
        previous = json.loads(MANIFEST.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if previous.get("skills") == manifest.get("skills") and previous.get("generatedAt"):
        manifest["generatedAt"] = previous["generatedAt"]


def write_outputs(built: dict[str, list[tuple[str, bytes]]], manifest: dict[str, object]) -> None:
    """全部内容已构建并校验完毕，这里才写盘。"""
    SKILLS_DIR.mkdir(parents=True, exist_ok=True)
    known = set(built)

    # 只清本插件 skills/ 下、名字不在已知集合里的目录；不递归删别处，也不动散落文件。
    for child in sorted(SKILLS_DIR.iterdir(), key=lambda p: p.name):
        if child.is_dir() and child.name not in known:
            print(f"[sync] 清理多余技能目录: skills/{child.name}")
            shutil.rmtree(child)

    removed = 0
    written = 0
    for name, files in sorted(built.items()):
        skill_dir = SKILLS_DIR / name
        skill_dir.mkdir(parents=True, exist_ok=True)
        expected = {relative for relative, _ in files}
        # 已知技能目录内也清掉源端已删除的文件，避免旧资源残留导致引用不一致。
        for path in sorted(skill_dir.rglob("*"), reverse=True):
            if path.is_file() and path.relative_to(skill_dir).as_posix() not in expected:
                path.unlink()
                removed += 1
        for relative, payload in files:
            destination = skill_dir / Path(relative)
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(payload)
            written += 1

    keep_generated_at_if_unchanged(manifest)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"[sync] 写入文件: {written} 个，清理旧文件: {removed} 个")
    print(f"[sync] manifest -> {relative_source(MANIFEST)}")


def main() -> None:
    print(f"[sync] 源: {SRC}")
    print(f"[sync] 目标: {PLUGIN}")
    built, manifest = build()
    write_outputs(built, manifest)
    print("[sync] 完成")


if __name__ == "__main__":
    main()
