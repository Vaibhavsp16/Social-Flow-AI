"""Local end-to-end test for the website re-crawl path.

Simulates the failing case: a source ingested with max_pages=1 (homepage only), then refreshed.
The refreshed source must cover many more pages and produce more chunks.

Usage: python tools/local_refresh_test.py [url]
"""
import json
import sys
import urllib.error
import urllib.request

BASE = "http://localhost:8000/api"
EMAIL = "refresh-test@example.com"
PASSWORD = "RefreshTest123"

url = sys.argv[1] if len(sys.argv) > 1 else "https://brim.co.in"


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


status, _ = call("POST", "/auth/signup", {"name": "Refresh Test", "email": EMAIL, "password": PASSWORD})
print("signup:", status)

status, login = call("POST", "/auth/login", {"email": EMAIL, "password": PASSWORD})
print("login:", status)
if status != 200:
    print(login)
    sys.exit(1)
token = login["access_token"]

status, projects = call("GET", "/projects", token=token)
if not projects:
    status, project = call("POST", "/projects", {"name": "Refresh Test Project", "industry": "Real Estate"}, token=token)
    project_id = project["id"]
else:
    project_id = projects[0]["id"]
print("project:", project_id)

status, bot = call("POST", "/bots", {
    "name": "refresh diag", "project_id": project_id, "shareable_slug": "refresh-diag-local",
}, token=token)
bot_id = bot["id"]
print("bot:", bot_id)

# Deliberately the broken shape: a single-page source, as produced before the crawler fix.
status, source = call("POST", f"/bots/{bot_id}/knowledge/website",
                      {"url": url, "max_pages": 1}, token=token)
print("add website (max_pages=1):", status)
status, before = call("GET", f"/knowledge/{source['id']}", token=token)
print("  before  pages:", before.get("pages_crawled"), "chunks:", before.get("chunks_count"),
      "warning:", before.get("coverage_warning"))

status, refreshed = call("POST", f"/knowledge/{before['id']}/refresh", {"max_pages": 20}, token=token)
print("refresh:", status)
status, after = call("GET", f"/knowledge/{before['id']}", token=token)
print("  after   pages:", after.get("pages_crawled"), "chunks:", after.get("chunks_count"),
      "warning:", after.get("coverage_warning"))

status, _ = call("DELETE", f"/bots/{bot_id}", token=token)
print("cleanup:", status)
