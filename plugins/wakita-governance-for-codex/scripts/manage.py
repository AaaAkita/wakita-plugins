#!/usr/bin/env python3
"""预览、安装角色并管理本地保护和审计数据。"""

import argparse
import difflib
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "hooks"))
from common import audit_file, codex_home, data_dir, data_lock, normalized_path, protected_file, read_protected, write_protected, stdout_utf8

stdout_utf8()
TEMPLATES = ROOT / "templates" / "agents"
OWNERSHIP = data_dir() / "installed-roles.json"
PENDING = data_dir() / "pending-role.json"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def role_state():
    if not OWNERSHIP.exists():
        return {}
    data = json.loads(OWNERSHIP.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or any(not isinstance(k, str) or not isinstance(v, str) for k, v in data.items()):
        raise ValueError("角色安装记录格式错误")
    return data


def role_plans():
    owned = role_state()
    plans = []
    for src in sorted(TEMPLATES.glob("wakita-*.toml")):
        dst = codex_home() / "agents" / src.name
        content = src.read_bytes()
        current = dst.read_bytes() if dst.exists() else None
        if current is None:
            status = "待安装"
        elif owned.get(src.name) == digest(current):
            status = "已安装" if current == content else "冲突：已管理的旧版本需手动处理"
        else:
            status = "冲突：已有文件未由本插件管理或已被修改"
        plans.append((src, dst, content, status))
    if len(plans) != 4:
        raise ValueError("角色模板不完整")
    return plans


def roles(action):
    if action == "preview":
        if PENDING.exists():
            print(f"发现未完成的角色安装记录，请先人工核对：{PENDING}")
        for _, dst, content, status in role_plans():
            show_role(dst, content, status)
        return
    with data_lock():
        if PENDING.exists():
            raise ValueError(f"上次安装未完成，请检查角色文件及记录后手动处理：{PENDING}")
        change_roles(action)


def show_role(dst, content, status):
    print(f"{dst}：{status}")
    if status.startswith("冲突"):
        try:
            existing = dst.read_text(encoding="utf-8").splitlines()
            proposed = content.decode("utf-8").splitlines()
            print("\n".join(difflib.unified_diff(existing, proposed, fromfile="现有文件", tofile="新模板", lineterm="")))
        except UnicodeError:
            print("无法按 UTF-8 展示差异；请手动比较。")


def change_roles(action):
    plans = role_plans()
    owned = role_state()
    if action == "install":
        for _, dst, content, status in plans:
            show_role(dst, content, status)
        if any(status.startswith("冲突") for _, _, _, status in plans):
            raise ValueError("检测到角色冲突，未安装；请手动查看现有文件和模板差异")
        (codex_home() / "agents").mkdir(parents=True, exist_ok=True)
        for _, dst, content, status in plans:
            if status == "已安装":
                continue
            # 先留下可恢复记录，再独占创建；异常时不自动认领或删除目标文件。
            PENDING.write_text(json.dumps({"path": str(dst), "sha256": digest(content)}, ensure_ascii=False, indent=2), encoding="utf-8")
            with dst.open("xb") as stream:
                stream.write(content)
            owned[dst.name] = digest(content)
            save_ownership(owned)
            PENDING.unlink()
        print("角色文件已写入；重新打开会话后确认角色能否使用。")
    else:
        for name, expected in list(owned.items()):
            if name not in {src.name for src, _, _, _ in plans}:
                print(f"保留未知记录：{name}")
                continue
            path = codex_home() / "agents" / name
            if not path.exists():
                print(f"角色文件不存在，登记记录保留供核对：{path}")
            elif digest(path.read_bytes()) == expected:
                print(f"文件与登记指纹一致，请用户确认后手动移除：{path}")
            else:
                print(f"文件已修改，保留并请用户核对：{path}")
        print("为避免与其他程序同时修改时误删文件，本命令不会自动删除角色或登记记录。")


def save_ownership(owned):
    temp = OWNERSHIP.with_suffix(".tmp")
    temp.write_text(json.dumps(owned, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temp, OWNERSHIP)


def legacy_files():
    root = codex_home() / "plugins" / "cache" / "wakita-plugins" / "wakita-governance"
    if not root.exists():
        return []
    return sorted(p for version in root.iterdir() if version.is_dir() for p in (version / "hooks" / "rules.protected.json", version / "hooks" / "audit.log") if p.is_file())


def migrate(source, project_root):
    source = Path(source).resolve(strict=True)
    if source not in [p.resolve() for p in legacy_files()]:
        raise ValueError("来源必须是列出的旧插件数据文件")
    if source.name == "rules.protected.json":
        target = protected_file()
        if target.exists():
            raise ValueError(f"目标已存在，未迁移：{target}；请先人工比较")
        if not project_root:
            raise ValueError("迁移保护清单需要指定旧清单对应的项目根目录")
        raw = json.loads(source.read_text(encoding="utf-8"))
        items = raw.get("protected_files") if isinstance(raw, dict) else None
        if not isinstance(items, list) or any(not isinstance(p, str) or not p or Path(p).is_absolute() or ".." in Path(p.replace('\\', '/')).parts for p in items):
            raise ValueError("旧清单格式或路径无效，未迁移")
        paths = [normalized_path(p, project_root) for p in items]
        data_dir().mkdir(parents=True, exist_ok=True)
        with target.open("x", encoding="utf-8") as stream:
            json.dump(paths, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
    else:
        target = data_dir() / "legacy-audit.log"
        if target.exists():
            raise ValueError(f"目标已存在，未迁移：{target}；请先人工比较")
        data_dir().mkdir(parents=True, exist_ok=True)
        with source.open("rb") as src, target.open("xb") as dst:
            shutil.copyfileobj(src, dst)
        print("提示：旧审计原文可能包含命令和敏感内容，已单独保留，不写入新审计日志。")
    print(f"已复制 {source} → {target}；原文件保留。")


def main():
    parser = argparse.ArgumentParser(description="Wakita for Codex 管理工具")
    sub = parser.add_subparsers(dest="command", required=True)
    role = sub.add_parser("roles", help="预览、安装角色或查看卸载信息")
    role.add_argument("action", choices=("preview", "install", "uninstall"))
    for name in ("lock", "unlock"):
        item = sub.add_parser(name, help="保护或解除保护文件")
        item.add_argument("path")
    sub.add_parser("status", help="查看位置与状态")
    audit = sub.add_parser("audit", help="查看最近的操作记录")
    audit.add_argument("--lines", type=int, default=20)
    sub.add_parser("legacy", help="列出旧数据，不迁移")
    old = sub.add_parser("migrate", help="复制明确选择的旧数据，保留原文件")
    old.add_argument("source")
    old.add_argument("--project-root")
    args = parser.parse_args()
    if args.command == "roles":
        roles(args.action)
    elif args.command in ("lock", "unlock"):
        path = normalized_path(args.path, Path.cwd())
        with data_lock():
            paths = read_protected()
            if args.command == "lock" and path not in paths:
                paths.append(path)
            elif args.command == "unlock" and path in paths:
                paths.remove(path)
            else:
                print("状态未改变：", path)
                return
            write_protected(paths)
        print(("已加入保护：" if args.command == "lock" else "已解除保护：") + path)
        print("仅检查受支持的文件补丁；终端和其他工具可能绕过。")
    elif args.command == "status":
        print("插件文件：", ROOT)
        print("保护清单：", protected_file())
        print("审计记录：", audit_file())
        print("受保护文件数：", len(read_protected()))
        print("钩子启用、信任与当前运行副本：未知；请在 Codex 的 /hooks 中核对。")
    elif args.command == "audit":
        if args.lines < 1 or args.lines > 1000:
            raise ValueError("行数须在 1 到 1000 之间")
        if not audit_file().exists():
            print("没有找到新审计记录；这不能证明钩子已启用。")
        else:
            from collections import deque
            with audit_file().open(encoding="utf-8") as stream:
                for line in deque(stream, maxlen=args.lines):
                    print(line.rstrip())
    elif args.command == "legacy":
        files = legacy_files()
        print("\n".join(str(p) for p in files) if files else "没有找到旧缓存数据。")
    elif args.command == "migrate":
        with data_lock():
            migrate(args.source, args.project_root)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, RuntimeError, json.JSONDecodeError) as exc:
        print("操作未完成：", exc, file=sys.stderr)
        sys.exit(1)
