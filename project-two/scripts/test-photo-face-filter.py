#!/usr/bin/env python3
"""Verify face filtering excludes stale results after a source photo changes."""
import os
from pathlib import Path
import sqlite3
import sys
import tempfile

with tempfile.TemporaryDirectory() as folder:
    os.environ["HOME_DATA_DIR"] = folder
    ROOT = Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import run
    import photo_index
    import photo_face_scan

    db = sqlite3.connect(run.PHOTO_INDEX_DB)
    db.row_factory = sqlite3.Row
    photo_index.migrate(db)
    db.execute("INSERT INTO sources(id,root,label,created_at,last_seen_at) VALUES(1,'/Volumes/test','test',1,1)")
    db.execute("""INSERT INTO scan_runs(id,source_id,status,started_at,updated_at,excludes_json)
        VALUES(1,1,'completed',1,1,'[]')""")
    db.execute("""INSERT INTO media_files(source_id,rel_path,parent_path,name,extension,kind,size,
        mtime_ns,status,first_seen_run,last_seen_run,updated_at)
        VALUES(1,'家庭影像库/2025/2025-01/a.jpg','家庭影像库/2025/2025-01',
        'a.jpg','jpg','image',1000,123,'active',1,1,1)""")
    photo_face_scan.schema(db)
    db.execute("""INSERT INTO photo_face_scan(source_id,rel_path,size,mtime_ns,status,face_count,
        max_face_area,confidence,updated_at) VALUES(1,'家庭影像库/2025/2025-01/a.jpg',
        1000,123,'done',2,0.02,0.9,1)""")
    db.commit()

    def total(mode):
        result = run.photo_browse_items({"scope": ["all"], "faces": [mode]})
        assert result["ok"], result
        return result["total"]

    assert total("face") == 1
    assert total("portrait") == 1
    db.execute("UPDATE media_files SET mtime_ns=124 WHERE source_id=1")
    db.commit()
    assert total("face") == 0
    assert total("portrait") == 0
    assert total("all") == 1
    db.close()
print("photo face filter: ok")
