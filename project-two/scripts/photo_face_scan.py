#!/usr/bin/env python3
"""Resumable local face-presence scan of S300's 384 px photo cache."""
from __future__ import annotations

import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import run  # noqa: E402 - reuse the gallery's version-checked thumbnail generator

SCRIPT = Path(__file__).with_name("photo_face_detect.swift")
STOP = run.DATA_DIR / "photo-face-scan.pause"
LOCK = run.DATA_DIR / "photo-face-scan.lock"


def schema(conn: sqlite3.Connection) -> None:
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS photo_face_scan (
          source_id INTEGER NOT NULL, rel_path TEXT NOT NULL,
          size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL,
          status TEXT NOT NULL, face_count INTEGER NOT NULL DEFAULT 0,
          max_face_area REAL NOT NULL DEFAULT 0, confidence REAL NOT NULL DEFAULT 0,
          error TEXT, updated_at INTEGER NOT NULL,
          PRIMARY KEY (source_id, rel_path)
        );
        CREATE TABLE IF NOT EXISTS photo_face_scan_runs (
          id INTEGER PRIMARY KEY, status TEXT NOT NULL, total INTEGER NOT NULL,
          processed INTEGER NOT NULL DEFAULT 0, with_faces INTEGER NOT NULL DEFAULT 0,
          errors INTEGER NOT NULL DEFAULT 0, started_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL, finished_at INTEGER
        );
    """)


def scan(limit: int | None, sample: bool = False) -> dict:
    if sys.platform != "darwin" or not shutil.which("swift"):
        raise RuntimeError("此扫描需要 Mac 和 Swift 运行环境")
    run.DATA_DIR.mkdir(parents=True, exist_ok=True)
    with LOCK.open("a+b") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise RuntimeError("已有一个人脸扫描实例在运行") from exc
        with sqlite3.connect(run.PHOTO_INDEX_DB, timeout=30) as conn:
            schema(conn)
            sid = run._photo_browse_source(conn)
            if sid is None:
                raise RuntimeError("照片索引为空")
            root = Path(conn.execute("SELECT root FROM sources WHERE id=?", (sid,)).fetchone()[0])
            if not os.path.ismount(root):
                raise RuntimeError("S300 尚未挂载")
            ordering = "ORDER BY random()" if sample else "ORDER BY m.rel_path"
            pending = conn.execute("""
                SELECT m.rel_path,m.kind,m.size,m.mtime_ns,m.inode
                FROM media_files m LEFT JOIN photo_face_scan f
                  ON f.source_id=m.source_id AND f.rel_path=m.rel_path
                  AND f.size=m.size AND f.mtime_ns=m.mtime_ns AND f.status IN ('done','error')
                WHERE m.source_id=? AND m.status='active' AND m.kind='image'
                  AND m.rel_path GLOB '家庭影像库/*' AND f.rel_path IS NULL
            """ + ordering, (sid,)).fetchall()
            if limit is not None:
                pending = pending[:limit]
            now = int(time.time())
            cursor = conn.execute("INSERT INTO photo_face_scan_runs(status,total,started_at,updated_at) VALUES('running',?,?,?)", (len(pending), now, now))
            run_id = cursor.lastrowid
            conn.commit()
            STOP.unlink(missing_ok=True)
            count = faces = errors = 0
            status = "completed"
            detector = subprocess.Popen(["swift", str(SCRIPT)], stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                        text=True, bufsize=1)
            try:
                for rel, kind, size, mtime, inode in pending:
                    if STOP.exists():
                        status = "paused"
                        break
                    if not os.path.ismount(root):
                        status = "disconnected"
                        break
                    try:
                        run.photo_browse_preview({"path": [rel], "size": ["384"]})
                        thumb = run._photo_thumb_cache(root, sid, kind, size, mtime, inode, rel)
                        assert detector.stdin is not None and detector.stdout is not None
                        detector.stdin.write(json.dumps({"path": str(thumb)}, ensure_ascii=False) + "\n")
                        detector.stdin.flush()
                        output = detector.stdout.readline()
                        if not output:
                            raise RuntimeError("本机人脸检测程序已退出")
                        result = json.loads(output)
                        if "error" in result:
                            raise ValueError(result["error"])
                        face_count = int(result["faces"])
                        area = float(result["maxArea"])
                        confidence = float(result["confidence"])
                        state, error = "done", None
                        faces += face_count > 0
                    except FileNotFoundError:
                        status = "disconnected"
                        break
                    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
                        state, error = "error", type(exc).__name__
                        face_count = area = confidence = 0
                        errors += 1
                        if errors >= 10 and errors > count // 10:
                            status = "error"
                    conn.execute("""INSERT INTO photo_face_scan
                        (source_id,rel_path,size,mtime_ns,status,face_count,max_face_area,confidence,error,updated_at)
                        VALUES(?,?,?,?,?,?,?,?,?,?)
                        ON CONFLICT(source_id,rel_path) DO UPDATE SET
                          size=excluded.size,mtime_ns=excluded.mtime_ns,status=excluded.status,
                          face_count=excluded.face_count,max_face_area=excluded.max_face_area,
                          confidence=excluded.confidence,error=excluded.error,updated_at=excluded.updated_at""",
                        (sid, rel, size, mtime, state, face_count, area, confidence, error, int(time.time())))
                    count += 1
                    if count % 25 == 0 or status == "error":
                        conn.execute("UPDATE photo_face_scan_runs SET processed=?,with_faces=?,errors=?,updated_at=? WHERE id=?",
                                     (count, faces, errors, int(time.time()), run_id))
                        conn.commit()
                        print(json.dumps({"processed": count, "total": len(pending), "with_faces": faces, "errors": errors}), flush=True)
                    if status == "error":
                        break
            finally:
                if detector.stdin:
                    detector.stdin.close()
                try:
                    detector.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    detector.kill()
                    detector.wait()
                conn.execute("UPDATE photo_face_scan_runs SET status=?,processed=?,with_faces=?,errors=?,updated_at=?,finished_at=? WHERE id=?",
                             (status, count, faces, errors, int(time.time()), int(time.time()), run_id))
                conn.commit()
            return {"status": status, "processed": count, "total": len(pending), "with_faces": faces, "errors": errors}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int)
    parser.add_argument("--sample", action="store_true", help="random pilot sample")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("--limit must be positive")
    print(json.dumps(scan(args.limit, args.sample), ensure_ascii=False), flush=True)
