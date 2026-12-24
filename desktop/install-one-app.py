"""Install the finished Mac build and leave one indexed app entry.

Run after electron-builder has finished creating the DMG and ZIP artifacts.
Personal data lives in ~/Library/Application Support and is never touched here.
"""

import datetime as dt
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import time
import uuid


NAME = "我家里的一切.app"
BUNDLE_ID = "com.junbai.familyvault"
ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "desktop/release/mac-arm64" / NAME
INSTALLED = Path("/Applications") / NAME
WORKSPACE = Path.home() / "Documents/ChatGPT"
TRASH = Path.home() / ".Trash"


def version(app: Path) -> str:
    if not app.is_dir() or app.is_symlink():
        raise RuntimeError(f"应用副本不存在或是链接：{app}")
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    if info.get("CFBundleIdentifier") != BUNDLE_ID:
        raise RuntimeError(f"应用标识不匹配：{app}")
    return info["CFBundleShortVersionString"]


def running_installed() -> bool:
    result = subprocess.run(["ps", "-axo", "command="], capture_output=True, text=True,
                            errors="replace", check=True)
    executable = str(INSTALLED / "Contents/MacOS/我家里的一切")
    return any(line.startswith(executable) for line in result.stdout.splitlines())


def stop_installed() -> None:
    if not running_installed():
        return
    subprocess.run(["osascript", "-e", 'tell application "我家里的一切" to quit'], check=True)
    for _ in range(30):
        if not running_installed():
            return
        time.sleep(0.5)
    raise RuntimeError("正式应用仍在运行，安装已停止")


def build_copy(path: Path) -> bool:
    try:
        rel = path.resolve().relative_to(WORKSPACE.resolve())
    except ValueError:
        return False
    return rel.parts[-4:] == ("desktop", "release", "mac-arm64", NAME)


def indexed_build_copies() -> set[Path]:
    query = f'kMDItemCFBundleIdentifier == "{BUNDLE_ID}"'
    result = subprocess.run(["mdfind", query], capture_output=True, text=True, check=True)
    return {Path(line) for line in result.stdout.splitlines() if line and build_copy(Path(line))}


def to_trash(path: Path, label: str) -> Path:
    TRASH.mkdir(exist_ok=True)
    target = TRASH / f"我家里的一切-{label}-{dt.datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}.app"
    path.rename(target)
    return target


def install() -> None:
    if sys.platform != "darwin":
        raise RuntimeError("此安装流程仅适用于 Mac")
    expected = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    if version(SOURCE) != expected:
        raise RuntimeError("构建产物版本与 VERSION 不一致，未安装")
    if INSTALLED.exists():
        version(INSTALLED)
    stop_installed()

    # Copy to a staging path first, so a failed copy cannot damage the installed app.
    token = uuid.uuid4().hex[:10]
    staging = INSTALLED.parent / f".familyvault-stage-{token}.app"
    previous = INSTALLED.parent / f".familyvault-previous-{token}.app"
    try:
        subprocess.run(["ditto", "--rsrc", "--extattr", str(SOURCE), str(staging)], check=True)
        if version(staging) != expected:
            raise RuntimeError("暂存应用版本校验失败")
        if (staging / "Contents/Resources/payload/VERSION").read_text().strip() != expected:
            raise RuntimeError("暂存应用内容版本校验失败")
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(staging)], check=True)
        had_previous = INSTALLED.exists()
        if had_previous:
            INSTALLED.rename(previous)
        try:
            staging.rename(INSTALLED)
            if version(INSTALLED) != expected:
                raise RuntimeError("安装后的版本校验失败")
        except Exception:
            if had_previous and previous.exists():
                if INSTALLED.exists():
                    to_trash(INSTALLED, "安装失败副本")
                previous.rename(INSTALLED)
            raise
        if previous.exists():
            print("旧正式版已移到废纸篓：", to_trash(previous, "旧正式版"))
    finally:
        if staging.exists():
            shutil.rmtree(staging)

    # Builder's .app and older checkout builds are launchable duplicates.
    for candidate in sorted(indexed_build_copies() | {SOURCE}):
        if candidate.exists() and candidate != INSTALLED:
            version(candidate)
            print("构建副本已移到废纸篓：", to_trash(candidate, "构建副本"))
    remaining = [p for p in indexed_build_copies() if p.exists()]
    if remaining:
        raise RuntimeError(f"仍有工程目录应用副本：{remaining}")
    subprocess.run(["open", "-a", str(INSTALLED)], check=True)
    print(json.dumps({"installed": str(INSTALLED), "version": expected, "build_copies": 0}, ensure_ascii=False))


if __name__ == "__main__":
    install()
