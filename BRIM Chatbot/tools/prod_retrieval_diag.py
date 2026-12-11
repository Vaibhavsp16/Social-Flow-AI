"""End-to-end production check: ingest a site, then ask questions whose answers live on INNER pages.

Creates a throwaway bot, ingests the site, prints crawl metadata, asks questions through the
public chat endpoint, then deletes the bot.

Usage: python tools/prod_retrieval_diag.py https://example.com [max_pages]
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
max_pages = int(sys.argv[2]) if len(sys.argv) > 2 else 20

QUESTIONS = [
    "What does BRIM say about real estate branding?",
    "What is the difference between website design and website development?",
    "Which newspaper did BRIM partner with for a real estate event?",
]


def call(method, path, body=None, token=None, timeout=300):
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
        return exc.code, exc.read().decode()


token = None
bot_id = None
try:
    status, login = call("POST", "/auth/login", {"email": EMAIL, "password": PASSWORD})
    token = login["access_token"]
    status, projects = call("GET", "/projects", token=token)
    project_id = projects[0]["id"]

    status, bot = call("POST", "/bots", {
        "name": "retrieval diag temp",
        "project_id": project_id,
        "shareable_slug": "retrieval-diag-temp",
    }, token=token)
    bot_id = bot["id"]
    slug = bot["shareable_slug"]
    print("bot:", bot_id, slug)

    status, source = call("POST", f"/bots/{bot_id}/knowledge/website",
                          {"url": url, "max_pages": max_pages}, token=token)
    print("ingest:", status)

    status, sources = call("GET", f"/bots/{bot_id}/knowledge", token=token)
    for item in sources:
        meta = item.get("metadata") or {}
        print(" source:", item["id"], item["name"][:60], "chunks:", item.get("chunks_count"))
        if isinstance(meta, dict):
            print("   pages_crawled:", meta.get("pages_crawled"),
                  "discovered:", meta.get("discovered_urls"),
                  "truncated:", meta.get("truncated"),
                  "warning:", meta.get("coverage_warning"))
            for page in (meta.get("pages") or [])[:6]:
                print("    page:", page.get("character_count"), page.get("url"))

    status, conv = call("POST", f"/public/conversations/{slug}", {
        "visitor_id": "diag-visitor", "channel": "web", "timezone": "Asia/Calcutta",
    })
    conv_id = conv["id"] if isinstance(conv, dict) else None
    print("conversation:", status, conv_id)

    for question in QUESTIONS:
        status, reply = call("POST", f"/public/conversations/{conv_id}/messages",
                             {"message": question}, timeout=180)
        print("\nQ:", question)
        if status == 200 and isinstance(reply, dict):
            print("A:", (reply.get("reply") or "").strip()[:400])
            for cite in (reply.get("citations") or []):
                print("   cite:", cite.get("source_name"), cite.get("similarity_score"), cite.get("url") or cite.get("source_url") or "")
        else:
            print("ERR", status, str(reply)[:300])
finally:
    if token and bot_id:
        status, _ = call("DELETE", f"/bots/{bot_id}", token=token)
        print("\ncleanup delete bot:", status)
