"""Vendored from job-hunt-cloud/tools/firecrawl.py. Change: only the usage paths.
Firecrawl REST client + CLI. Needs FIRECRAWL_API_KEY (https://firecrawl.dev).

  python applydesk/vendor/firecrawl.py search 'site:ie.linkedin.com/jobs/view "account executive" Dublin' --tbs qdr:w --limit 20
  python applydesk/vendor/firecrawl.py scrape https://jobs.ashbyhq.com/vanta/...

Search prints JSON lines {url, title, description}; scrape prints the page as Markdown.
Firecrawl will not scrape linkedin.com, but search results from it are fine.
"""
import argparse, json, os, sys
import requests

API = "https://api.firecrawl.dev/v2"


def _headers():
    key = os.environ.get("FIRECRAWL_API_KEY")
    if not key:
        raise SystemExit("FIRECRAWL_API_KEY is not set (see .env.example)")
    return {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def search(query, limit=20, tbs=None):
    body = {"query": query, "limit": limit, "sources": ["web"]}
    if tbs:
        body["tbs"] = tbs
    r = requests.post(f"{API}/search", headers=_headers(), json=body, timeout=60)
    r.raise_for_status()
    data = r.json().get("data") or {}
    web = data.get("web", data) if isinstance(data, dict) else data
    return [{"url": w.get("url", ""), "title": w.get("title", ""), "description": w.get("description", "")} for w in web or []]


def scrape(url, only_main=True):
    body = {"url": url, "formats": ["markdown"], "onlyMainContent": only_main}
    r = requests.post(f"{API}/scrape", headers=_headers(), json=body, timeout=120)
    r.raise_for_status()
    return (r.json().get("data") or {}).get("markdown", "")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("search"); s.add_argument("query"); s.add_argument("--limit", type=int, default=20); s.add_argument("--tbs", help="qdr:d | qdr:w | qdr:m")
    c = sub.add_parser("scrape"); c.add_argument("url")
    a = ap.parse_args()
    if a.cmd == "search":
        for row in search(a.query, a.limit, a.tbs):
            print(json.dumps(row, ensure_ascii=False))
    else:
        sys.stdout.write(scrape(a.url))
