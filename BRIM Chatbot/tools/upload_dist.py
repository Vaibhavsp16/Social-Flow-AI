"""Upload a Vite build to the FTP document root using active-mode FTP.

Usage:
    FTP_PASS=... python tools/upload_dist.py [local_dir] [remote_subdir]

Paths are always resolved from the FTP root, because ProFTPD rejects a STOR path that is
relative to a directory we just changed into.
"""
import ftplib
import os
import sys

HOST = "72.61.169.217"
USER = "vaibhav"
PASS = os.environ["FTP_PASS"]

local_dir = sys.argv[1] if len(sys.argv) > 1 else "frontend/dist"
remote_root = (sys.argv[2] if len(sys.argv) > 2 else "").strip("/")

ftp = ftplib.FTP()
ftp.connect(HOST, 21, timeout=60)
ftp.set_pasv(False)  # active mode, as the hosting provider instructed
ftp.login(USER, PASS)

made = set()


def ensure_dir(rel):
    if not rel or rel in made:
        return
    parts = rel.split("/")
    cur = []
    for part in parts:
        cur.append(part)
        path = "/".join(cur)
        if path in made:
            continue
        try:
            ftp.mkd(path)
        except ftplib.error_perm:
            pass  # already exists
        made.add(path)


sent = []
failed = []

for root, _dirs, files in os.walk(local_dir):
    rel = os.path.relpath(root, local_dir).replace("\\", "/")
    rel = "" if rel == "." else rel
    target = "/".join(x for x in [remote_root, rel] if x)
    ensure_dir(target)
    for name in files:
        if name == ".htaccess":
            continue  # nginx ignores it
        remote_path = "/".join(x for x in [target, name] if x)
        try:
            with open(os.path.join(root, name), "rb") as fh:
                ftp.storbinary(f"STOR {remote_path}", fh)
            sent.append(remote_path)
        except ftplib.error_perm as exc:
            failed.append(f"{remote_path}: {exc}")

ftp.quit()
print(f"uploaded {len(sent)} files")
for path in sent:
    print("  ", path)
if failed:
    print("FAILED:")
    for item in failed:
        print("  ", item)
    sys.exit(1)
