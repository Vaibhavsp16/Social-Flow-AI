"""Diagnose the production crawler: create a throwaway bot, ingest a site, read the metadata.

The bot is deleted at the end, including on failure. Nothing else in the account is touched.
Usage: python tools/prod_crawl_diag.py https://example.com [max_pages]
"""
import json
import os
import sys
import urllib.error
import urllib.request

BASE = "https://brim-api-dxgh.onrender.com/api"
# Credentials come from the environment: this file lives in the repository and must not carry
# a working production login.
EMAIL = os.environ.get("BRIM_EMAIL")
PASSWORD = os.environ.get("BRIM_PASSWORD")
if not EMAIL or not PASSWORD:
    raise SystemExit("Set BRIM_EMAIL and BRIM_PASSWORD before running.")

url = sys.argv[1] if len(sys.argv) > 1 else "https://brim.co.in"
max_pages = int(sys.argv[2]) if len(sys.argv) > 2 else 12


def call(method, path, body=None, token=None, timeout=240):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode()
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode()
        return exc.code, raw


token = None
bot_id = None
try:
    status, login = call("POST", "/auth/login", {"email": EMAIL, "password": PASSWORD})
    print("login:", status)
    if status != 200:
        print(login)
        sys.exit(1)
    token = login["access_token"]

    status, projects = call("GET", "/projects", token=token)
    print("projects:", status, [p["id"] for p in projects] if status == 200 else projects)
    project_id = projects[0]["id"]

    status, bot = call(
        "POST", "/bots",
        {"name": "crawl diag temp", "project_id": project_id, "shareable_slug": "crawl-diag-temp"},
        token=token,
    )
    print("create bot:", status, bot.get("id") if isinstance(bot, dict) else bot)
    if status not in (200, 201):
        sys.exit(1)
    bot_id = bot["id"]
    print("shareable_slug:", bot.get("shareable_slug"))

    print("crawling", url, "max_pages", max_pages, "...")
    status, source = call(
        "POST", f"/bots/{bot_id}/knowledge/website",
        {"url": url, "max_pages": max_pages}, token=token, timeout=300,
    )
    print("add website:", status)
    if isinstance(source, dict):
        for key in ("id", "name", "source_url", "processing_status", "chunks_count", "metadata"):
            if key in source:
                print(" ", key, "=", source[key])
    else:
        print(" ", source)
finally:
    if token and bot_id:
        status, _ = call("DELETE", f"/bots/{bot_id}", token=token)
        print("cleanup delete bot:", status)
