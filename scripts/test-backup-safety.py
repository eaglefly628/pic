#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""备份安全回归测试——不起服务器，直接调 run.py 里的函数，数据目录用临时目录（不碰真实数据）。
  ① 自动历史和 keep- 安全副本各只保留最近 3 份
  ② 乐观并发：备份版本基线 比磁盘旧 → 拒绝(stale)，磁盘不动；内容没变 → unchanged；老客户端不能覆盖且留冲突副本
  ③ 备份版本基线 只用于校验、不落盘
  ④ backup_get 防目录穿越（../、绝对路径、backups/ 外的软链接都拿不到）
  ⑤ 新写的文件权限 600；_tighten_perms 把旧版留下的 644 收成 600
  ⑥ backup_keep 存安全副本、不动 current.home；非本系统数据拒收
  ⑦ backup_list 按时间倒序，安全副本按真实时间穿插
用法：python3 scripts/test-backup-safety.py
"""
import datetime as dt
import importlib.util
import json
import os
import shutil
import stat
import sys
import tempfile
import time
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="home-backup-test-"))
os.environ["HOME_DATA_DIR"] = str(TMP)
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from backup_versions import next_versions
spec = importlib.util.spec_from_file_location("home_run", ROOT / "run.py")
run = importlib.util.module_from_spec(spec)
spec.loader.exec_module(run)
assert run.DATA_DIR == TMP, f"数据目录没指到临时目录：{run.DATA_DIR}"

FAILS = []


def check(cond, msg):
    print(("  ✓ " if cond else "  ✗ ") + msg)
    if not cond:
        FAILS.append(msg)


BK = TMP / "backups"
AUTO = "我家里的一切-备份-{}.home"
KEEP = "keep-恢复前-{}.home"


def stamp(day: dt.date, hh: int, mm: int = 0) -> str:
    return f"{day:%Y%m%d}-{hh:02d}{mm:02d}00"


# ───────── ① 三份轮转 ─────────
print("① 三份轮转")
shutil.rmtree(BK); BK.mkdir()
today = dt.date.today()
auto_files = {}   # name -> (day, stamp)
for offset in range(0, 120):
    day = today - dt.timedelta(days=offset)
    n = 20 if offset < 3 else 2          # 最近三天很勤（一天 20 次），再往前一天两次
    for i in range(n):
        st = stamp(day, i if n == 20 else 9 + i * 8)
        name = AUTO.format(st)
        (BK / name).write_text("x")
        auto_files[name] = (day, st)
keep_files = []
for offset in range(0, 15):
    st = stamp(today - dt.timedelta(days=offset), 12)
    name = KEEP.format(st)
    (BK / name).write_text("k")
    keep_files.append((st, name))
total_before = len(list(BK.glob("*.home")))

run._prune_backups()

remaining = {f.name for f in BK.glob("*.home")}
by_stamp = sorted(auto_files.items(), key=lambda kv: kv[1][1])
expected_auto = {name for name, _ in by_stamp[-run.BACKUP_KEEP:]}
check({n for n in remaining if n in auto_files} == expected_auto, "自动备份只留最新三份")
kept_keep = sorted(n for n in remaining if n.startswith("keep-"))
expect_keep = sorted(n for _, n in sorted(keep_files)[-run.BACKUP_KEEP:])
check(kept_keep == expect_keep, "安全副本只留最新三份")
print(f"  （{total_before} 份 → {len(remaining)} 份）")

base = {'backup_versions': {'finance': 36, 'shared': 119, 'health': 0},
        'localStorage': {'home.backupVersions.v2': '{"shared":119}', 'k': 'same'}, 'indexedDB': []}
updated = {'backup_versions': base['backup_versions'],
           'localStorage': {'home.backupVersions.v2': '{"shared":120}', 'k': 'same'}, 'indexedDB': []}
check(next_versions(base, updated) == base['backup_versions'], "备份号自身变化不会再制造新版本")

# ───────── ② ③ 乐观并发 / 备份版本基线 不落盘 ─────────
print("② 乐观并发")
shutil.rmtree(BK); BK.mkdir()
for f in (TMP / "current.home", TMP / "meta.json"):
    if f.exists():
        f.unlink()


def save(ls, base=None, protocol=True):
    b = {"__home_backup": 1, "v": 1, "localStorage": ls, "indexedDB": []}
    if protocol:
        b["syncProtocol"] = run.SYNC_PROTOCOL
    if base is not None:
        b["baseBackupVersions"] = base if isinstance(base,dict) else {"finance":0,"shared":0,"health":0}
    time.sleep(0.003)      # savedAt 是毫秒，保证单调
    return run.backup_save(json.dumps(b, ensure_ascii=False).encode("utf-8"))


r1 = save({"k": "v1"}, base=0)
check(r1.get("ok") is True, "首次写入（磁盘为空）放行")
t1 = r1["savedAt"]
r2 = save({"k": "v2"}, base=r1["backup_versions"])
check(r2.get("ok") is True and r2["savedAt"] > t1, "带上最新 备份版本基线 的写入放行")
t2 = r2["savedAt"]
r3 = save({"k": "v3"}, base=t1)
check(r3.get("ok") is False and r3.get("error") == "version-conflict" and r3.get("backup_versions") == r2["backup_versions"], "备份版本基线 过期 → 拒绝(stale)，并告知磁盘时间")
cur = json.loads((TMP / "current.home").read_text(encoding="utf-8"))
check(cur["localStorage"]["k"] == "v2" and cur["savedAt"] == t2, "被拒绝时磁盘内容纹丝不动")
r4 = save({"k": "legacy-change"}, protocol=False)
check(r4.get("ok") is False and r4.get("error") == "legacy-client" and r4.get("conflictCopy"), "老客户端不能覆盖，内容另存冲突副本")
r4b = save({"k": "missing-base"})
check(r4b.get("ok") is False and r4b.get("error") == "version-conflict" and r4b.get("conflictCopy"), "缺少 备份版本基线 的客户端不能覆盖")
r5 = save({"k": "v2"}, base=0, protocol=False)
check(r5.get("ok") is True and r5.get("unchanged") is True and r5["savedAt"] == t2, "内容没变 → unchanged（旧页面也不会制造重复写入）")
cur = json.loads((TMP / "current.home").read_text(encoding="utf-8"))
check("baseBackupVersions" not in cur, "③ 备份版本基线 不落盘")
check(cur.get("dataVersion") == run.DATA_VERSION and cur.get("appVersion") == run.APP_VERSION and cur.get("syncProtocol") == run.SYNC_PROTOCOL, "落盘带 dataVersion / appVersion / syncProtocol")
check(len(list(BK.glob("我家里的一切-备份-*.home"))) == 2, "两次有效写入 → 两份自动历史备份")
check(len(list(BK.glob("keep-*.home"))) == 3, "三次被拒（过期、旧客户端、缺基线）的改动各自保留为冲突副本")
cloud_return = {"__home_backup": 1, "v": 1, "localStorage": {"k": "v2"}, "indexedDB": [],
                "syncProtocol": run.SYNC_PROTOCOL, "baseBackupVersions": r2["backup_versions"],
                "backup_versions": {**r2["backup_versions"], "health": 12}}
synced = run.backup_save(json.dumps(cloud_return).encode())
check(synced.get("ok") is True and synced["backup_versions"]["health"] == 12,
      "云端版本高于本机时，使用同步前本机基线可完成落盘")

# ───────── ④ 防穿越 ─────────
print("④ backup_get 防穿越")
real = sorted(BK.glob("*.home"))[-1].name
check(run.backup_get(real) is not None, "正常文件名能取到")
for bad in ("../current.home", "..\\current.home", "/etc/passwd", "", ".", "..", "current.home", "x.txt", "sub/" + real):
    check(run.backup_get(bad) is None, f"拒绝 {bad!r}")
if hasattr(os, "symlink"):
    link = BK / "evil.home"
    try:
        os.symlink(TMP / "current.home", link)
        check(run.backup_get("evil.home") is None, "backups/ 里指向外面的软链接也拿不到")
    except OSError:
        print("  （本系统不能建软链接，跳过）")
    finally:
        if link.is_symlink():
            link.unlink()

# ───────── ⑤ 权限 ─────────
print("⑤ 文件权限")
if os.name == "nt":
    print("  （Windows 无 POSIX 权限，跳过）")
else:
    mode = lambda p: stat.S_IMODE(p.stat().st_mode)
    check(mode(TMP / "current.home") == 0o600, "current.home 是 600")
    check(all(mode(f) == 0o600 for f in BK.glob("*.home")), "backups/*.home 都是 600")
    victim = sorted(BK.glob("*.home"))[0]
    os.chmod(victim, 0o644)
    os.chmod(TMP / "current.home", 0o644)
    run._tighten_perms()
    check(mode(victim) == 0o600 and mode(TMP / "current.home") == 0o600, "_tighten_perms 把 644 收成 600")

# ───────── ⑥ backup_keep ─────────
print("⑥ 安全副本")
before = (TMP / "current.home").read_bytes()
rk = run.backup_keep(json.dumps({"__home_backup": 1, "localStorage": {"k": "local-state"}, "baseBackupVersions": 123}).encode())
check(rk.get("ok") is True and rk["name"].startswith("keep-恢复前-"), f"存成 {rk.get('name')}")
kf = BK / rk["name"]
kj = json.loads(kf.read_text(encoding="utf-8"))
check(kf.is_file() and kj["localStorage"]["k"] == "local-state" and "baseBackupVersions" not in kj, "副本内容正确、备份版本基线 已剥掉")
check((TMP / "current.home").read_bytes() == before, "current.home 没被碰")
rb = run.backup_keep(b'{"hello": 1}')
check(rb.get("ok") is False, "非本系统数据拒收")
rb2 = run.backup_keep(b"not json")
check(rb2.get("ok") is False, "坏 JSON 拒收（不抛异常）")

# ───────── ⑦ backup_list 顺序 ─────────
print("⑦ 列表顺序")
lst = run.backup_list()["backups"]
names = [it["name"] for it in lst]
stamps = [run._stamp_of(BK / n) for n in names]
check(stamps == sorted(stamps, reverse=True), "按时间倒序（最新在前）")
check(names[0].startswith("keep-"), "刚存的安全副本排在最前（按真实时间穿插，不按文件名分堆）")
check(all(set(it) >= {"name", "bytes", "mtime"} for it in lst), "每项有 name / bytes / mtime")

shutil.rmtree(TMP, ignore_errors=True)
print()
if FAILS:
    print(f"✗ {len(FAILS)} 项失败：")
    for f in FAILS:
        print("   -", f)
    sys.exit(1)
print("全部通过 ✓")
