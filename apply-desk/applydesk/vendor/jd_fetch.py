"""Vendored from job-hunt-cloud/tools/jd_fetch.py. Change: only the usage path (the customer folder's jobs/).
Print the full job-description text for a job URL, using the best method available.

  python applydesk/vendor/jd_fetch.py "<job url>" > <customer folder>/jobs/<job_id>/jd.txt

Order: LinkedIn guest API (linkedin.com/jobs/view/<id>) -> Greenhouse/Ashby/Lever APIs -> plain HTTP -> Firecrawl scrape.
"""
import html, os, re, sys, time
import requests

H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/127 Safari/537.36"}


def plain(s):
    s = re.sub(r"<(br|/p|/li|/h\d)[^>]*>", "\n", s or "", flags=re.I)
    s = html.unescape(re.sub(r"<[^>]+>", " ", s))
    return re.sub(r"[ \t]+", " ", re.sub(r"\n\s*\n+", "\n\n", s)).strip()


def linkedin(url):
    m = re.search(r"linkedin\.com/jobs/view/(?:[^/]*-)?(\d+)", url)
    if not m:
        return None
    for wait in (0, 5, 15):  # guest API rate-limits bursts (429/999)
        time.sleep(wait)
        r = requests.get(f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{m.group(1)}", headers=H, timeout=20)
        if r.status_code == 200:
            break
    else:
        return None
    t = re.search(r'class="top-card-layout__title[^"]*"[^>]*>(.*?)<', r.text, re.S)
    co = re.search(r'topcard__org-name-link[^>]*>\s*(.*?)\s*<', r.text, re.S)
    body = re.search(r'show-more-less-html__markup[^>]*>(.*?)</div>', r.text, re.S)
    if not body:
        return None
    head = f"{html.unescape(t.group(1).strip()) if t else ''} | {html.unescape(co.group(1).strip()) if co else ''}\n\n"
    return head + plain(body.group(1))


def ats(url):
    m = re.search(r"greenhouse\.io/(?:embed/job_app\?for=)?([\w-]+)/jobs/(\d+)", url)
    if m:
        r = requests.get(f"https://boards-api.greenhouse.io/v1/boards/{m.group(1)}/jobs/{m.group(2)}", headers=H, timeout=20)
        if r.ok:
            j = r.json(); return f"{j.get('title','')}\n\n" + plain(html.unescape(j.get("content", "")))
    m = re.search(r"jobs\.lever\.co/([\w-]+)/([\w-]+)", url)
    if m:
        r = requests.get(f"https://api.lever.co/v0/postings/{m.group(1)}/{m.group(2)}", headers=H, timeout=20)
        if r.ok:
            j = r.json(); return f"{j.get('text','')}\n\n{j.get('descriptionPlain','')}\n" + "\n".join(
                f"{l.get('text','')}\n{plain(l.get('content',''))}" for l in j.get("lists", []))
    m = re.search(r"jobs\.ashbyhq\.com/([\w.-]+)/([\w-]+)", url)
    if m:
        r = requests.get(f"https://api.ashbyhq.com/posting-api/job-board/{m.group(1)}", headers=H, timeout=20)
        if r.ok:
            for j in r.json().get("jobs", []):
                if m.group(2) in (j.get("jobUrl", "") + j.get("id", "")):
                    return f"{j.get('title','')}\n\n{j.get('descriptionPlain','')}"
    return None


def direct(url):
    if "linkedin.com" in url:
        return None
    r = requests.get(url, headers=H, timeout=30)
    if r.ok and len(r.text) > 2000:
        txt = plain(re.sub(r"<(script|style|nav|footer|header)[^>]*>.*?</\1>", " ", r.text, flags=re.S | re.I))
        return txt if len(txt) > 800 else None
    return None


def firecrawl(url):
    if not os.environ.get("FIRECRAWL_API_KEY") or "linkedin.com" in url:
        return None
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from firecrawl import scrape
    return scrape(url)


def fetch(url):
    for fn in (linkedin, ats, direct, firecrawl):
        try:
            txt = fn(url)
            if txt:
                return txt
        except Exception as e:
            print(f"{fn.__name__}: {str(e)[:100]}", file=sys.stderr)
    return None


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Windows consoles default to cp1252
    out = fetch(sys.argv[1])
    if not out:
        raise SystemExit("Could not fetch the JD. For LinkedIn from the cloud, search the title + company to find the company's own posting.")
    print(out)
