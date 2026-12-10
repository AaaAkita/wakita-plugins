"""本地运行数据和受保护路径，供钩子与管理命令共用。"""

import json
import os
from contextlib import contextmanager
from pathlib import Path


def codex_home():
    return Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex").expanduser()


def data_dir():
    return codex_home() / "wakita-governance-for-codex"


def protected_file():
    return data_dir() / "protected.json"


def audit_file():
    return data_dir() / "audit.jsonl"


def normalized_path(value, cwd):
    path = Path(value).expanduser()
    if not path.is_absolute():
        path = Path(cwd) / path
    return os.path.normcase(str(path.resolve(strict=False)))


def read_protected():
    path = protected_file()
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list) or not all(isinstance(p, str) and Path(p).is_absolute() for p in data):
        raise ValueError("保护清单格式错误")
    return data


def write_protected(paths):
    data_dir().mkdir(parents=True, exist_ok=True)
    tmp = protected_file().with_suffix(".tmp")
    tmp.write_text(json.dumps(paths, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, protected_file())


@contextmanager
def data_lock():
    """串行化本插件的状态更新；异常退出留下的锁需人工确认后清理。"""
    data_dir().mkdir(parents=True, exist_ok=True)
    lock_path = data_dir() / "update.lock"
    try:
        fd = os.open(str(lock_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise RuntimeError(f"数据正被另一个管理操作使用；如确认已异常退出，请检查并移除锁文件：{lock_path}")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(str(os.getpid()))
        yield
    finally:
        lock_path.unlink()


def stdout_utf8():
    import sys
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError, OSError):
            pass
