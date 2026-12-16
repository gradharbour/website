"""Vendored from job-hunt-cloud/tools/linkedin_scan.py. Changes, and only these: the keyword list comes from the command
line (the founder's own list is not vendored; targets come from the customer's profile.md), `is_top` comes from the
vendored companies module, the output goes to <customer folder>/jobs/linkedin_latest.json, and the loop sits in main() so
importing the file does not start a scan. The search itself is unchanged.

  python applydesk/vendor/linkedin_scan.py <customer folder> "keyword one,keyword two"

LinkedIn guest-API scan (last 7 days, Ireland). Works from a home connection; blocked in cloud sandboxes.
Writes <customer folder>/jobs/linkedin_latest.json. Prefer find_jobs.py, which also filters and de-duplicates."""
import requests, re, html, time, json, csv, sys
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from companies import is_top as top
H={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/127 Safari/537.36"}


def main(folder, KW):
    rows={}
    for k in KW:
        for start in (0,25,50):
            u="https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search"
            try:
                r=requests.get(u,params={"keywords":k,"location":"Ireland","f_TPR":"r604800","start":start},headers=H,timeout=20)
            except Exception as e:
                print("err",e,file=sys.stderr);continue
            if r.status_code!=200: print("status",r.status_code,k,file=sys.stderr); time.sleep(30); continue
            cards=r.text.split('<li')
            if len(cards)<2: break
            for c in cards[1:]:
                jid=re.search(r'jobPosting:(\d+)',c); t=re.search(r'base-search-card__title[^>]*>(.*?)<',c,re.S)
                co=re.search(r'base-search-card__subtitle[^>]*>\s*(?:<a[^>]*>)?\s*([^<]+?)\s*<',c,re.S); loc=re.search(r'job-search-card__location[^>]*>(.*?)<',c,re.S)
                dt=re.search(r'datetime="([^"]+)"',c)
                if not (jid and t and co): continue
                row=dict(id=jid.group(1),title=html.unescape(t.group(1).strip()),company=html.unescape(co.group(1).strip()),location=html.unescape(loc.group(1).strip()) if loc else "",date=dt.group(1) if dt else "",kw=k)
                rows.setdefault(row["id"],row)
            time.sleep(3)
    out=os.path.join(folder,"jobs"); os.makedirs(out,exist_ok=True)
    json.dump(list(rows.values()),open(os.path.join(out,"linkedin_latest.json"),"w",encoding="utf-8"),ensure_ascii=False,indent=1)
    print("total",len(rows),"top",sum(top(r["company"]) for r in rows.values()))


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    main(sys.argv[1], [k.strip() for k in sys.argv[2].split(",") if k.strip()])
