# Community Watchlists

Starter lists of companies with **public ATS job boards**, grouped by domain and region. Importing one adds its boards to your local `_ats_watchlist.json`, so the next Daily Triage scan checks them. That costs no AI tokens and needs no API key.

```bash
python3 fetch_jobs.py --import-watchlist community_watchlists/ai_and_saas_israel.json
```

Boards you already have are skipped, and nothing is ever removed. To turn a board off, use **Settings → Job Sources**.

| File | Companies |
|------|-----------|
| `ai_and_saas_israel.json` | Israeli AI, SaaS, fintech and platform companies |
| `healthtech_israel.json` | Israeli clinical AI, digital health and wellness companies |

## Format

```json
{
  "name": "AI & B2B SaaS — Israel",
  "description": "One line on who this list is for.",
  "region": "Israel",
  "verified": "2026-12-03",
  "companies": [
    { "company": "Acme", "ats": "greenhouse", "slug": "acme" },
    { "company": "Acme", "ats": "comeet", "slug": "acme", "uid": "AB.123" }
  ]
}
```

`ats` is one of `greenhouse`, `lever`, `ashby`, `workable` or `comeet`. The `slug` is the board name in the public job-board URL:

| ATS | Job-board URL | Public API the scanner calls |
|-----|---------------|------------------------------|
| Greenhouse | `boards.greenhouse.io/{slug}` | `boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true` |
| Lever | `jobs.lever.co/{slug}` | `api.lever.co/v0/postings/{slug}?mode=json` |
| Ashby | `jobs.ashbyhq.com/{slug}` | `api.ashbyhq.com/posting-api/job-board/{slug}` |
| Workable | `apply.workable.com/{slug}` | `apply.workable.com/api/v3/accounts/{slug}/jobs` |
| Comeet | `comeet.com/jobs/{slug}/{uid}` | `comeet.co/careers-api/2.0/company/{uid}/positions` |

**Tip:** in Settings → Job Sources, paste any company job URL. The app detects the ATS and slug for you, and **Test** shows how many roles the board lists.

## Contributing a list

1. Add or extend a JSON file here: one region and domain per file, named `<domain>_<region>.json`.
2. Include only public boards, with no personal data. Check every board with **Test** in Job Sources, or run `python3 fetch_jobs.py --test-source '{"type":"greenhouse","slug":"acme"}'`.
3. Update `verified`, then open a pull request.
