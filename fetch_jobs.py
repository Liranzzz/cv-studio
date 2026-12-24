#!/usr/bin/env python3
"""
Zero-Token Deterministic Job Fetcher & Pre-Filter for ~/CV (v3)

Pure HTTP/JSON (requests + BeautifulSoup). No browser automation, no LLM calls.

Sources:
  1. Gmail job alerts (Jobs_Alerts label + recent alert emails) -> LinkedIn guest API, Built In, ATS links
  2. Company ATS APIs from ~/CV/_ats_watchlist.json: Greenhouse, Comeet, Ashby, Lever, Workable
     (seeded with Israeli AI / B2B SaaS companies; new boards auto-harvested from Gmail and VC-board links)
  3. Israeli VC boards via Getro's search API: Viola, Grove, TLV Partners (+ Pitango if reachable)
  4. Secret Tel Aviv (SHUSHU and JobFox are checked but have no public job data, so they're skipped)
  5. Custom sources from user_config.json: extra company ATS boards and generic careers pages
Every source can be turned on/off in user_config.json "job_sources" (see cv_config.py); target roles,
negative keywords and excluded companies also come from user_config.json (defaults = the lists below).

CLI:
  python3 fetch_jobs.py                          full scan -> candidates.json
  python3 fetch_jobs.py --detect-source <url>    one JSON line: {"ok", "source": {...}} for user_config.json
  python3 fetch_jobs.py --test-source '<json>'   one JSON line: {"ok", "type", "total", "matching": [...]}
  python3 fetch_jobs.py --import-watchlist <file> merge a community_watchlists/ preset into _ats_watchlist.json

Rules:
  - 180-day cooldown is checked BEFORE any company-specific request (ATS API, job page) whenever the
    company is known in advance, so locked companies cost zero network calls.
  - Duplicates are merged across sources, closed/dead pages dropped, posting age normalized to an
    integer `age_days` (jobs older than 45 days dropped), text capped at 12,000 chars.
"""
from __future__ import annotations  # `X | None` annotations on Python 3.9 (macOS default)


import re
import sys
import json
import time
import base64
import contextlib
import signal
import threading
import html as html_lib
from pathlib import Path
from datetime import datetime, timezone, timedelta
from urllib.parse import urlparse, parse_qs, unquote, urljoin
from concurrent.futures import ThreadPoolExecutor
import requests
from bs4 import BeautifulSoup

from google.oauth2.credentials import Credentials
from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cv_config  # noqa: E402  (~/CV/user_config.json: filters + job sources)

# Query parameters that identify a posting, not tracking. Greenhouse-embedded careers pages share one URL for every role
# (e.g. .../job-description/?gh_jid=123), so stripping the whole query would merge different roles into one id.
# Keep in sync with urlKey() in dashboard/lib/types.ts: the dashboard derives each job's id from the same key.
ID_PARAMS = ("gh_jid", "jid", "jobid", "job_id", "job", "id", "posting_id", "positionid", "reqid", "req_id")


def url_key(url: str) -> str:
    """A job URL without tracking parameters: the identity used for dedupe, ignores and the dashboard's job id."""
    base, _, query = (url or "").partition("?")
    keep = sorted(f"{k}={v}" for k, _, v in (part.partition("=") for part in query.split("&")) if k.lower() in ID_PARAMS and v)
    return f"{base}?{'&'.join(keep)}" if keep else base


def dedupe_candidates(items: list[dict]) -> list[dict]:
    """One entry per job id (url_key), keeping the first position. When two share an id, the richer entry wins:
    a manual add, then more job text, then the newer discovery."""
    def rank(c: dict):
        return (bool(c.get("manual")), len(c.get("raw_text") or ""), c.get("discovered_at") or c.get("added_at") or "")
    best: dict[str, dict] = {}
    for c in items:
        k = url_key(c.get("url", ""))
        if k not in best or rank(c) > rank(best[k]):
            best[k] = c
    seen, out = set(), []
    for c in items:
        k = url_key(c.get("url", ""))
        if k not in seen:
            seen.add(k)
            out.append(best[k])
    return out


# --- Configuration ---
CV_DIR = cv_config.CV_DIR  # $CV_HOME, else ~/CV
GMAIL_DIR = Path.home() / ".gmail-mcp"
CREDENTIALS_PATH = GMAIL_DIR / "credentials.json"
OAUTH_KEYS_PATH = GMAIL_DIR / "gcp-oauth.keys.json"
IGNORED_JOBS_PATH = CV_DIR / "_ignored_jobs.json"
WATCHLIST_PATH = CV_DIR / "_ats_watchlist.json"
TRACKER_PATH = CV_DIR / "_tracker_status.json"
COOLDOWN_HISTORY_PATH = CV_DIR / "_cooldown_history.json"
OUTPUT_PATH = CV_DIR / "candidates.json"

COOLDOWN_DAYS = 180
MAX_AGE_DAYS = 45
EMAIL_LOOKBACK_DAYS = 14
TEXT_LIMIT = 12000

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9,he;q=0.8",
}
JSON_HEADERS = {**HEADERS, "Accept": "application/json"}

# Pages that load fine (HTTP 200) but describe a closed, expired or missing job.
DEAD_PAGE_MARKERS = [
    "no longer accepting applications",      # LinkedIn closed job
    "selected job is inactive or does not exist",  # Secret Tel Aviv
    "this job is no longer available",
    "job is no longer available",
    "this job has expired",
    "this position has been filled",
    "the job you are looking for is no longer",
]

# Strings LinkedIn's login wall puts where the company name should be.
JUNK_COMPANY_PATTERN = re.compile(
    r"^(user agreement|sign in|join now|linkedin|privacy policy|cookie policy|email or phone)?$", re.I
)

LINKEDIN_RETRY_WAITS = [5, 12, 25]  # seconds between attempts when LinkedIn serves the login wall

ISRAEL_LOCATIONS = [
    "israel", "tel aviv", "tel-aviv", "herzliya", "ra'anana", "raanana", "netanya",
    "kfar saba", "hod hasharon", "petah tikva", "petach tikva", "ramat gan", "givatayim",
    "yokneam", "haifa", "rishon", "rehovot", "rosh haayin", "bnei brak", "center district", "jerusalem",
]

# Getro-powered VC boards: (name, base URL, Getro collection id). Ids come from each board's __NEXT_DATA__.
GETRO_BOARDS = [
    ("Viola Ventures", "https://careers.viola-group.com", "6263"),
    ("Grove Ventures", "https://careers.grovevc.com", "9398"),
    ("TLV Partners", "https://jobs.tlv.partners", "190"),
]
PITANGO_URL = "https://jobs.pitango.co"

# What to look for comes only from user_config.json (Settings): target roles, negative keywords, excluded companies, location.
_CFG = cv_config.load_user_config()
# No target roles means nothing to look for (the dashboard asks for them before scanning); never fall back to PM titles.
TARGET_TITLE_KEYWORDS = [k.strip().lower() for k in (_CFG.get("target_roles") or []) if k and k.strip()]


def _location_terms(value) -> list | None:
    """location_filter -> lowercase terms a job's location must contain. "" = no filter (anywhere).
    Comma-separated, e.g. "Berlin, Remote". "Israel" also matches Israeli cities (ISRAEL_LOCATIONS)."""
    terms = [t.strip().lower() for t in re.split(r"[,;\n]", str(value or "")) if t.strip()]
    if not terms:
        return None
    return list(dict.fromkeys(terms + (ISRAEL_LOCATIONS if "israel" in terms else [])))


LOCATION_TERMS = _location_terms(_CFG.get("location_filter", "Israel"))
FILTERS_ISRAEL = LOCATION_TERMS is not None and "israel" in LOCATION_TERMS
EXCLUDED_TITLE_KEYWORDS = [k.strip().lower() for k in (_CFG.get("negative_keywords") or []) if k and k.strip()]
EXCLUDED_COMPANIES = {c.strip().lower() for c in (_CFG.get("excluded_companies") or []) if c and c.strip()}
GMAIL_ALERTS_LABEL = (_CFG.get("gmail_alerts_label") or "Jobs_Alerts").strip()
GMAIL_URL_DATES = {}  # job URL -> ISO date of the newest alert email that linked to it (source_type "email")

# Seed for ~/CV/_ats_watchlist.json (written on first run, then extended automatically).
# Every entry was verified against its public API; Comeet uids were harvested from VC-board job links.
SEED_WATCHLIST = [
    *[{"company": c, "ats": "greenhouse", "slug": s} for c, s in [
        ("Similarweb", "similarweb"), ("Riskified", "riskified"), ("Taboola", "taboola"), ("AppsFlyer", "appsflyer"),
        ("Connecteam", "connecteam"), ("Datarails", "datarails"), ("Duda", "duda"), ("Eleos Health", "eleoshealth"),
        ("Forter", "forter"), ("Nanit", "nanit"), ("Obligo", "obligo"), ("Pagaya", "pagaya"), ("Pagaya", "pagayais"),
        ("Payoneer", "payoneer"), ("Tomorrow.io", "tomorrow"), ("Unframe", "unframe"), ("Via", "via"),
        ("Yotpo", "yotpo"), ("Aidoc", "aidocmedical"), ("Bringg", "bringg"), ("PhaseV", "phasev"),
    ]],
    *[{"company": c, "ats": "ashby", "slug": s} for c, s in [
        ("Lemonade", "lemonade"), ("HoneyBook", "honeybook"), ("Venn", "venn"), ("Wonderful", "wonderful"),
        ("OurRitual", "ourritual"), ("Lumana", "lumana"), ("Pencil", "pencil"), ("Snappy", "snappy"),
        ("Stigg", "stigg"), ("Sweep", "sweep"), ("Novidea", "novidea"), ("Empathy", "empathy"),
    ]],
    {"company": "Tonkean", "ats": "lever", "slug": "tonkean"},
    *[{"company": c, "ats": "comeet", "slug": s, "uid": u} for c, s, u in [
        ("Guesty", "guesty", "10.000"), ("Navina", "navina", "E6.00C"), ("Personetics", "personetics", "83.00A"),
        ("Buildots", "buildots", "36.004"), ("EX.CO", "exco", "F0.005"), ("Immunai", "immunai", "37.009"),
        ("MDClone", "mdclone", "66.004"), ("Zencity", "zencity", "56.00B"), ("HyperGuest", "hyperguest", "09.00B"),
    ]],
    {"company": "REAL", "ats": "workable", "slug": "real-dev-inc"},
]

# Set by SIGTERM (the dashboard's "Stop Scan"): every stage stops early, and the jobs found so far are still saved.
STOP = threading.Event()


def _request_stop(signum, frame):
    STOP.set()
    print("\nStop requested: finishing with the jobs found so far…", flush=True)
    signal.signal(signal.SIGTERM, signal.SIG_DFL)  # a second SIGTERM ends the process immediately


# Jobs dropped during fetching, with the reason; written to candidates.json so nothing vanishes silently.
SKIPPED = []
# How many requests the cooldown pre-check avoided, reported at the end.
STATS = {"ats_boards_skipped_cooldown": 0, "jobs_skipped_cooldown_prefetch": 0}


# --- 1. Cooldown, ignore list, matching helpers ---
def normalize_company(name: str) -> str:
    cleaned = re.sub(r"\b(inc|ltd|corp|co|ai|technologies|tech|io|labs|israel|group)\b", "", name.lower())
    return re.sub(r"[^a-z0-9]", "", cleaned)


def _days_since(date_str: str, now: float):
    try:
        dt = datetime.fromisoformat(str(date_str).replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return max(0, int((now - dt.timestamp()) / 86400))


def load_tracker() -> dict:
    """{folder: (status, applied_at)} from _tracker_status.json (legacy files store just the status string)."""
    try:
        data = json.loads(TRACKER_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}
    out = {}
    for name, v in (data or {}).items():
        entry = {"status": v} if isinstance(v, str) else (v if isinstance(v, dict) else {})
        out[name] = (entry.get("status"), entry.get("applied_at"))
    return out


def load_cooldown_history() -> list:
    """[(company, date)] from the optional _cooldown_history.json: {"Co": "2026-05-01"}, {"Co": {"last_applied": ...}}
    or [{"company": "Co", "applied_at": ...}] (same formats the dashboard accepts)."""
    try:
        data = json.loads(COOLDOWN_HISTORY_PATH.read_text(encoding="utf-8"))
    except Exception:
        return []
    def date_of(v):
        if isinstance(v, str):
            return v
        if isinstance(v, dict):
            return next((v[k] for k in ("last_applied", "applied_at", "date", "lastApplied") if isinstance(v.get(k), str)), None)
        return None
    rows = [(str(e.get("company", "")), date_of(e)) for e in data if isinstance(e, dict)] if isinstance(data, list) else \
           [(k, date_of(v)) for k, v in data.items()] if isinstance(data, dict) else []
    return [(c, d) for c, d in rows if c and d]


def get_cooldown_companies() -> dict:
    """Returns {normalized_company_name: (original_folder_name, days_since_applied)} for companies Liran applied to.
    Draft folders (CV generated, never marked Applied in the dashboard) are skipped: no cooldown.
    The clock runs from the tracker's applied_at, else (pre-tracker folders) from the folder's latest file change."""
    cooldowns = {}
    now = time.time()
    if not CV_DIR.exists():
        return cooldowns
    tracker = load_tracker()

    skip_dirs = {"dashboard", "ui", "scripts", "__pycache__", "venv", ".venv", "node_modules", "community_watchlists", "interview_prep", "recordings"}
    for entry in CV_DIR.iterdir():
        if entry.is_dir() and not entry.name.startswith((".", "_")) and entry.name.lower() not in skip_dirs:
            status, applied_at = tracker.get(entry.name, (None, None))
            if status == "Draft":
                continue
            days_ago = _days_since(applied_at, now) if applied_at else None
            if days_ago is None:
                latest_mtime = entry.stat().st_mtime
                for subfile in entry.iterdir():
                    if subfile.is_file():
                        latest_mtime = max(latest_mtime, subfile.stat().st_mtime)
                days_ago = int((now - latest_mtime) / 86400)
            norm = normalize_company(entry.name)
            if len(norm) >= 3:
                cooldowns[norm] = (entry.name, days_ago)
    for company, date in load_cooldown_history():
        days_ago = _days_since(date, now)
        norm = normalize_company(company)
        if days_ago is not None and len(norm) >= 3 and (norm not in cooldowns or days_ago < cooldowns[norm][1]):
            cooldowns[norm] = (company, days_ago)
    return cooldowns


def cooldown_match(company: str, cooldowns: dict):
    """(folder_name, days_ago) for a company, trying leading word groups so "AT&T Israel R&D Center"
    matches an "AT&T" folder without loose substring matching ("Realtime X" must not match "REAL")."""
    words = company.split() if company else []
    for k in range(len(words), 0, -1):
        norm = normalize_company(" ".join(words[:k]))
        if norm and norm in cooldowns:
            return cooldowns[norm]
    return None


def is_locked(company: str, cooldowns: dict) -> bool:
    hit = cooldown_match(company, cooldowns)
    return bool(hit and hit[1] < COOLDOWN_DAYS)


def load_ignored_jobs() -> set:
    if not IGNORED_JOBS_PATH.exists():
        return set()
    try:
        data = json.loads(IGNORED_JOBS_PATH.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return {url_key(item.get("url", "")) for item in data if isinstance(item, dict)}
        if isinstance(data, dict):
            return set(data.keys())
    except Exception:
        pass
    return set()


def load_manual_candidates(ignored_urls: set) -> list:
    """Jobs added by hand in the dashboard ("+ Add Job Manually") survive a rescan unless rejected,
    older than MAX_AGE_DAYS, or a CV was generated for the company after the job was added."""
    try:
        old = json.loads(OUTPUT_PATH.read_text(encoding="utf-8")).get("candidates", [])
    except Exception:
        return []
    kept = []
    now = datetime.now(timezone.utc)
    cooldowns = get_cooldown_companies()
    for c in old:
        if not (isinstance(c, dict) and c.get("manual")) or url_key(c.get("url", "")) in ignored_urls:
            continue
        try:
            added = datetime.fromisoformat(c["added_at"].replace("Z", "+00:00"))
        except Exception:
            added = now
        if (now - added).days > MAX_AGE_DAYS:
            continue
        # Drop it once Liran marked the company Applied after adding the job (a Draft CV keeps it visible).
        hit = c.get("company") and cooldown_match(c["company"], cooldowns)
        if hit and hit[1] < (now - added).days:
            continue
        kept.append(c)
    return kept


# Zero-token seniority check: flag (don't drop) postings aimed at junior / 1-4 year profiles.
JUNIOR_FLAG = "Junior / 2-4y Role (Over-qualification risk)"
_JUNIOR_TITLE = re.compile(r"\b(junior|jr\.?|associate product manager|apm|entry[- ]level|intern(ship)?)\b", re.I)
_JUNIOR_BODY = re.compile(
    r"(?<!mentor )(?<!mentoring )(?<!coach )(?<!coaching )(?<!manage )(?<!managing )(?<!lead )"
    r"\b(junior product manager|associate product manager|entry[- ]level (?:role|position|product|pm)|"
    r"(?:designer|engineer|analyst|developer)s?\b[^.\n]{0,40}\b(?:step|move|transition|grow)\w* into (?:a )?product|"
    r"(?:this is a|a) junior\b)", re.I)
_LOW_YEARS = re.compile(r"\b(?:[0-3]\s*(?:-|–|to)\s*[1-4]|[12]\s*\+|(?:one|two)\+?)\s*(?:years?|yrs)\b", re.I)
_SENIOR_YEARS = re.compile(r"(?<![-–\d])(?<![-–\d] )(?<!to )\b(?:[4-9]|1\d)\s*(?:\+|(?:-|–|to)\s*\d+)?\s*(?:years?|yrs)\b|\b(?:four|five|six|seven)\+?\s*years\b", re.I)

def seniority_flag(title, text):
    """'Junior / 2-4y Role (Over-qualification risk)' when the posting targets junior or 1-4 year profiles."""
    body = text or ""
    if _JUNIOR_TITLE.search(title or "") or _JUNIOR_BODY.search(body):
        return JUNIOR_FLAG
    if _LOW_YEARS.search(body) and not _SENIOR_YEARS.search(body):
        return JUNIOR_FLAG
    return None


def title_matches(title: str) -> bool:
    t = title.lower()
    return any(kw in t for kw in TARGET_TITLE_KEYWORDS) and not any(bad in t for bad in EXCLUDED_TITLE_KEYWORDS)


def location_matches(text: str) -> bool:
    """True when the job location fits the user's location_filter (always true with no filter)."""
    if LOCATION_TERMS is None:
        return True
    t = (text or "").lower()
    return any(loc in t for loc in LOCATION_TERMS)


def html_to_text(fragment: str) -> str:
    """HTML (possibly entity-escaped, as Greenhouse returns it) -> clean line-separated text."""
    soup = BeautifulSoup(html_lib.unescape(fragment or ""), "html.parser")
    lines = [l.strip() for l in soup.get_text("\n").splitlines()]
    return "\n".join(l for l in lines if l)


# --- 2. Posting age ---
_REL_UNITS = {"minute": 0, "hour": 0, "day": 1, "week": 7, "month": 30}


def compute_age_days(value) -> int | None:
    """Integer days since posting from epoch seconds/ms, ISO dates, "November 20, 2026" or "3 days ago"."""
    if value in (None, ""):
        return None
    now = datetime.now(timezone.utc)
    try:
        if isinstance(value, (int, float)):
            ts = value / 1000 if value > 1e11 else value
            return max(0, (now - datetime.fromtimestamp(ts, timezone.utc)).days)
        s = str(value).strip()
        if re.search(r"\b(just now|today|moments? ago)\b", s, re.I):
            return 0
        rel = re.search(r"(\d+)\s+(minute|hour|day|week|month)s?\s+ago", s, re.I)
        if rel:
            return int(rel.group(1)) * _REL_UNITS[rel.group(2).lower()]
        iso = re.match(r"\d{4}-\d{2}-\d{2}", s)
        if iso:
            dt = datetime.fromisoformat(s.replace("Z", "+00:00")) if "T" in s else datetime.fromisoformat(iso.group(0))
            dt = dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
            return max(0, (now - dt).days)
        for fmt in ("%B %d, %Y", "%b %d, %Y", "%d %B %Y"):
            try:
                return max(0, (now - datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)).days)
            except ValueError:
                pass
    except Exception:
        pass
    return None


def compute_posted_date(value) -> str | None:
    """YYYY-MM-DD posting date from the same inputs as compute_age_days (exact for dates, approximate for "N days ago")."""
    if value in (None, ""):
        return None
    try:
        if isinstance(value, (int, float)):
            ts = value / 1000 if value > 1e11 else value
            return datetime.fromtimestamp(ts, timezone.utc).date().isoformat()
        s = str(value).strip()
        if re.fullmatch(r"\d{10,13}", s):
            return compute_posted_date(int(s))
        iso = re.match(r"\d{4}-\d{2}-\d{2}", s)
        if iso:
            if "T" in s:
                dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
                return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).astimezone(timezone.utc).date().isoformat()
            return iso.group(0)
        for fmt in ("%B %d, %Y", "%b %d, %Y", "%d %B %Y"):
            try:
                return datetime.strptime(s, fmt).date().isoformat()
            except ValueError:
                pass
    except Exception:
        pass
    days = compute_age_days(value)  # relative text: "3 days ago", "today"
    return (datetime.now(timezone.utc).date() - timedelta(days=days)).isoformat() if days is not None else None


# --- 3. ATS watchlist (persistent, auto-extended) ---
ATS_URL_PATTERNS = [
    ("greenhouse", re.compile(r"greenhouse\.io/(?:embed/job_app\?for=)?([a-z0-9\-]+)", re.I)),
    ("ashby", re.compile(r"jobs\.ashbyhq\.com/([A-Za-z0-9\-.]+)", re.I)),
    ("lever", re.compile(r"jobs\.lever\.co/([a-z0-9\-]+)", re.I)),
    ("workable", re.compile(r"apply\.workable\.com/(?:api/v\d/accounts/)?([a-z0-9\-]+)", re.I)),
    ("comeet", re.compile(r"comeet\.com/jobs/([a-z0-9\-_]+)/([0-9A-F]{2}\.[0-9A-F]{3})", re.I)),
]
_NOT_SLUGS = {"jobs", "embed", "boards", "job-boards", "j", "api"}


def board_key(entry: dict) -> str:
    return f"{entry['ats']}:{entry['slug'].lower()}"


def ats_board_from_url(url: str) -> dict | None:
    """Identify the company ATS board behind a job URL (for harvesting and for skipping covered jobs)."""
    for ats, pat in ATS_URL_PATTERNS:
        m = pat.search(url or "")
        if m and m.group(1).lower() not in _NOT_SLUGS:
            entry = {"ats": ats, "slug": m.group(1)}
            if ats == "comeet":
                entry["uid"] = m.group(2).upper()
            return entry
    return None


def _board_entries(data) -> list:
    """Board entries from a watchlist document: {"companies": [...]} or a bare list (older files).
    Keeps entries with a supported `ats` and a `slug` (Comeet also needs `uid`); unknown keys pass through."""
    entries = data.get("companies", []) if isinstance(data, dict) else data
    out = []
    for e in entries if isinstance(entries, list) else []:
        if not isinstance(e, dict):
            continue
        ats = str(e.get("ats", "")).strip().lower()
        slug = str(e.get("slug", "")).strip()
        if ats not in cv_config.ATS_TYPES or not slug or (ats == "comeet" and not e.get("uid")):
            continue
        out.append({**e, "ats": ats, "slug": slug, "company": e.get("company") or slug.replace("-", " ").title()})
    return out


def load_watchlist() -> list:
    if WATCHLIST_PATH.exists():
        try:
            return _board_entries(json.loads(WATCHLIST_PATH.read_text(encoding="utf-8")))
        except Exception as e:
            print(f"Couldn't read {WATCHLIST_PATH.name} ({e}); using the built-in seed list.")
    return [dict(e) for e in SEED_WATCHLIST]


def import_watchlist(path: str) -> dict:
    """Merge a preset (e.g. community_watchlists/ai_and_saas_israel.json) into _ats_watchlist.json. Existing boards are kept."""
    preset = Path(path).expanduser()
    if not preset.is_absolute() and not preset.exists():
        preset = CV_DIR / preset
    entries = _board_entries(json.loads(preset.read_text(encoding="utf-8")))
    watchlist = load_watchlist()
    known = {board_key(e) for e in watchlist}
    today = datetime.now(timezone.utc).date().isoformat()
    added = [{**e, "added": today, "from_preset": preset.name} for e in entries if board_key(e) not in known]
    save_watchlist(watchlist + added)
    return {"ok": True, "preset": preset.name, "in_preset": len(entries), "added": len(added), "total": len(watchlist) + len(added)}


def save_watchlist(entries: list):
    WATCHLIST_PATH.write_text(
        json.dumps({"updated_at": datetime.now(timezone.utc).isoformat(), "companies": entries}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def harvest_board(watchlist: list, url: str, company: str = "") -> bool:
    """Add the ATS board behind `url` to the watchlist if it's new. Returns True if added."""
    board = ats_board_from_url(url)
    if not board:
        return False
    known = {board_key(e) for e in watchlist}
    if board_key(board) in known:
        return False
    board["company"] = company or board["slug"].replace("-", " ").title()
    board["added"] = datetime.now(timezone.utc).date().isoformat()
    watchlist.append(board)
    return True


# --- 4. ATS fetchers (one board -> list of normalized job records, no detail-page fetches) ---
def _record(company, title, url, source, location, posted, text) -> dict:
    body = f"{title}\n{company}\nLocation: {location}\n\n{text}".strip()
    return {
        "company": company[:80], "title": title[:140], "url": url, "source": source,
        "location": location, "posted_age": str(posted or ""), "age_days": compute_age_days(posted),
        "posted_at": compute_posted_date(posted), "source_type": "ats",
        "raw_text": body[:TEXT_LIMIT],
    }


def fetch_greenhouse(e: dict) -> list:
    r = requests.get(f"https://boards-api.greenhouse.io/v1/boards/{e['slug']}/jobs?content=true", headers=JSON_HEADERS, timeout=20)
    r.raise_for_status()
    out = []
    for j in r.json().get("jobs", []):
        loc = " / ".join(filter(None, [(j.get("location") or {}).get("name", "")] + [o.get("name", "") for o in j.get("offices", [])]))
        if title_matches(j.get("title", "")) and location_matches(loc):
            company = j.get("company_name") or e["company"]
            out.append(_record(company, j["title"], j["absolute_url"], f"Greenhouse ({e['slug']})", loc,
                               j.get("first_published") or j.get("updated_at"), html_to_text(j.get("content", ""))))
    return out


def fetch_ashby(e: dict) -> list:
    r = requests.get(f"https://api.ashbyhq.com/posting-api/job-board/{e['slug']}", headers=JSON_HEADERS, timeout=20)
    r.raise_for_status()
    out = []
    for j in r.json().get("jobs", []):
        locs = [j.get("location") or ""] + [s.get("location", "") for s in j.get("secondaryLocations") or []]
        address = json.dumps(j.get("address") or {})
        loc = " / ".join(filter(None, locs))
        if j.get("isListed", True) and title_matches(j.get("title", "")) and (location_matches(loc) or location_matches(address)):
            out.append(_record(e["company"], j["title"], j["jobUrl"], f"Ashby ({e['slug']})", loc,
                               j.get("publishedAt"), j.get("descriptionPlain") or html_to_text(j.get("descriptionHtml", ""))))
    return out


def fetch_lever(e: dict) -> list:
    r = requests.get(f"https://api.lever.co/v0/postings/{e['slug']}?mode=json", headers=JSON_HEADERS, timeout=20)
    r.raise_for_status()
    out = []
    for j in r.json():
        cats = j.get("categories") or {}
        loc = " / ".join(cats.get("allLocations") or [cats.get("location") or ""])
        if title_matches(j.get("text", "")) and location_matches(loc):
            lists = "\n\n".join(f"{l.get('text', '')}\n{html_to_text(l.get('content', ''))}" for l in j.get("lists") or [])
            text = "\n\n".join(filter(None, [j.get("descriptionPlain", ""), lists, j.get("additionalPlain", "")]))
            out.append(_record(e["company"], j["text"], j["hostedUrl"], f"Lever ({e['slug']})", loc, j.get("createdAt"), text))
    return out


def comeet_token(e: dict) -> str:
    """Comeet's positions API needs the company token embedded in its public careers page."""
    page = requests.get(f"https://www.comeet.com/jobs/{e['slug']}/{e['uid']}", headers=HEADERS, timeout=20)
    m = re.search(r'"company_uid":\s*"[^"]+",\s*"token":\s*"([A-Za-z0-9]+)"', page.text)
    if not m:
        raise RuntimeError("Comeet token not found on careers page")
    return m.group(1)


def fetch_comeet(e: dict) -> list:
    def positions(token):
        return requests.get(f"https://www.comeet.co/careers-api/2.0/company/{e['uid']}/positions",
                            params={"token": token, "details": "true"}, headers=JSON_HEADERS, timeout=20)
    r = positions(e["token"]) if e.get("token") else None
    if r is None or not r.ok:  # no cached token, or it rotated
        e["token"] = comeet_token(e)
        r = positions(e["token"])
    r.raise_for_status()
    out = []
    for j in r.json():
        loc_obj = j.get("location") or {}
        loc = ", ".join(filter(None, [loc_obj.get("name"), loc_obj.get("city"), loc_obj.get("country")]))
        if title_matches(j.get("name", "")) and (location_matches(loc) or (FILTERS_ISRAEL and (loc_obj.get("country") or "").upper() == "IL")):
            text = "\n\n".join(f"{d.get('name', '')}\n{html_to_text(d.get('value') or '')}" for d in j.get("details") or [])
            out.append(_record(j.get("company_name") or e["company"], j["name"], j.get("url_active_page") or j.get("url_comeet_hosted_page"),
                               f"Comeet ({e['slug']})", loc, j.get("time_updated"), text))
    return out


class WorkableRateLimited(Exception):
    pass


def fetch_workable(e: dict) -> list:
    r = requests.post(f"https://apply.workable.com/api/v3/accounts/{e['slug']}/jobs", headers=JSON_HEADERS,
                      json={"query": "", "location": [], "department": [], "worktype": [], "remote": []}, timeout=20)
    if r.status_code == 429:
        raise WorkableRateLimited()
    r.raise_for_status()
    out = []
    for j in r.json().get("results", []):
        loc_obj = j.get("location") or {}
        loc = ", ".join(filter(None, [loc_obj.get("city"), loc_obj.get("region"), loc_obj.get("country")]))
        if not (title_matches(j.get("title", "")) and location_matches(loc + " " + json.dumps(j.get("locations") or []))):
            continue
        url = f"https://apply.workable.com/{e['slug']}/j/{j['shortcode']}/"
        text = ""
        time.sleep(1.5)
        d = requests.get(f"https://apply.workable.com/api/v2/accounts/{e['slug']}/jobs/{j['shortcode']}", headers=JSON_HEADERS, timeout=20)
        if d.status_code == 429:
            raise WorkableRateLimited()
        if d.ok:
            dj = d.json()
            text = "\n\n".join(html_to_text(dj.get(k) or "") for k in ("description", "requirements", "benefits"))
        out.append(_record(e["company"], j["title"], url, f"Workable ({e['slug']})", loc, j.get("published") or j.get("created"), text))
    return out


ATS_FETCHERS = {"greenhouse": fetch_greenhouse, "ashby": fetch_ashby, "lever": fetch_lever, "comeet": fetch_comeet}


def fetch_all_ats(watchlist: list, cooldowns: dict) -> list:
    """Query every watchlist board, skipping companies under the 180-day cooldown before any request."""
    active, records = [], []
    for e in watchlist:
        if is_locked(e.get("company", ""), cooldowns):
            STATS["ats_boards_skipped_cooldown"] += 1
        else:
            active.append(e)
    print(f"Querying {len(active)} company ATS boards ({STATS['ats_boards_skipped_cooldown']} skipped by the 180-day cooldown)...")

    def run(e):
        if STOP.is_set():
            return []
        try:
            return ATS_FETCHERS[e["ats"]](e)
        except Exception as ex:
            print(f"  {e['ats']}:{e['slug']} failed: {str(ex)[:120]}")
            return []

    with ThreadPoolExecutor(max_workers=6) as pool:
        for found in pool.map(run, [e for e in active if e["ats"] in ATS_FETCHERS]):
            records.extend(found)

    for e in (e for e in active if e["ats"] == "workable"):  # Workable rate-limits hard: one at a time
        if STOP.is_set():
            break
        try:
            records.extend(fetch_workable(e))
            time.sleep(1.5)
        except WorkableRateLimited:
            print("  Workable is rate-limiting (HTTP 429); skipping the remaining Workable boards this run.")
            break
        except Exception as ex:
            print(f"  workable:{e['slug']} failed: {str(ex)[:120]}")
    print(f"  ATS boards returned {len(records)} matching roles.")
    return records


# --- 5. Gmail alert extraction ---
def get_gmail_service():
    if not CREDENTIALS_PATH.exists():
        print("Gmail credentials not found — skipping Gmail.")
        return None

    cred_data = json.loads(CREDENTIALS_PATH.read_text(encoding="utf-8"))
    client_info = {}
    if OAUTH_KEYS_PATH.exists():
        raw_oauth = json.loads(OAUTH_KEYS_PATH.read_text(encoding="utf-8"))
        client_info = raw_oauth.get("installed") or raw_oauth.get("web") or {}

    creds = Credentials(
        token=cred_data.get("access_token"),
        refresh_token=cred_data.get("refresh_token"),
        token_uri=client_info.get("token_uri", "https://oauth2.googleapis.com/token"),
        client_id=cred_data.get("client_id") or client_info.get("client_id"),
        client_secret=cred_data.get("client_secret") or client_info.get("client_secret"),
    )

    if creds.expired and creds.refresh_token:
        creds.refresh(Request())
        cred_data["access_token"] = creds.token
        CREDENTIALS_PATH.write_text(json.dumps(cred_data, indent=2), encoding="utf-8")

    return build("gmail", "v1", credentials=creds)


def extract_urls_from_html(html: str) -> list:
    soup = BeautifulSoup(html, "html.parser")
    urls = []
    for a in soup.find_all("a", href=True):
        href = a["href"]
        if "google.com/url?" in href:
            qs = parse_qs(urlparse(href).query)
            href = qs.get("q", [href])[0]
        # Amazon SES click tracking (Built In, HireMeTech): .../awstrack.me/L0/<percent-encoded target>/1/<id>
        # The target's own slashes are encoded as %2F, so it ends at the first literal "/" after "/L0/".
        if "awstrack.me/L0/" in href:
            href = href.split("/L0/", 1)[1].split("/", 1)[0]
        href = unquote(href)
        if any(domain in href for domain in [
            "linkedin.com/comm/jobs/view/",
            "linkedin.com/jobs/view/",
            "comeet.com/jobs/",
            "greenhouse.io/",
            "jobs.lever.co/",
            "jobs.ashbyhq.com/",
            "apply.workable.com/",
            "careers.hibob.com/",
            "builtin.com/job/",
            "jobs.secrettelaviv.com/job/",
        ]):
            li_match = re.search(r"linkedin\.com/(?:comm/)?jobs/view/(\d+)", href)
            if li_match:
                href = f"https://www.linkedin.com/jobs/view/{li_match.group(1)}"
            else:
                href = url_key(href)
            urls.append(href)
    return list(dict.fromkeys(urls))


GMAIL_SCAN_CACHE = CV_DIR / ".gmail_scanned_ids.json"
GMAIL_SCAN_CACHE_MAX = 2000
GMAIL_GET_PACING_S = 0.15


def _load_gmail_scan_cache() -> dict:
    """{message_id: {"urls": [...], "at": iso}} for alert emails parsed in earlier runs (insertion-ordered, oldest first)."""
    try:
        data = json.loads(GMAIL_SCAN_CACHE.read_text(encoding="utf-8"))
        ids = data.get("ids") if isinstance(data, dict) else None
        return dict(ids) if isinstance(ids, dict) else {}
    except (OSError, ValueError):
        return {}


def _save_gmail_scan_cache(cache: dict) -> None:
    items = list(cache.items())[-GMAIL_SCAN_CACHE_MAX:]  # keep the newest 2,000
    try:
        tmp = GMAIL_SCAN_CACHE.with_suffix(".tmp")
        tmp.write_text(json.dumps({"ids": dict(items)}), encoding="utf-8")
        tmp.replace(GMAIL_SCAN_CACHE)
    except OSError as e:
        print(f"Could not save the Gmail scan cache: {e}")


def _is_gmail_quota_error(e: "HttpError") -> bool:
    status = getattr(getattr(e, "resp", None), "status", None)
    detail = f"{e} {getattr(e, 'content', b'')!r}"
    return status in (403, 429) and any(k in detail for k in ("rateLimitExceeded", "userRateLimitExceeded", "Quota exceeded", "quotaExceeded"))


def fetch_gmail_job_urls() -> list:
    # An expired/revoked token (invalid_grant) can surface at the explicit refresh or lazily on any .execute().
    try:
        return _fetch_gmail_job_urls()
    except RefreshError:
        print("Gmail OAuth token expired — skipping Gmail (re-run: npx @gongrzhe/server-gmail-autoauth-mcp auth)")
        return []


def _fetch_gmail_job_urls() -> list:
    service = get_gmail_service()
    if not service:
        return []

    print("Scanning Gmail job alerts...")
    label = GMAIL_ALERTS_LABEL.replace(" ", "-")  # Gmail search syntax: spaces in label names become dashes
    query = f'(label:{label} OR subject:"Product Manager" OR subject:"job alert") newer_than:{EMAIL_LOOKBACK_DAYS}d'
    messages, page_token = [], None
    try:
        while True:
            results = service.users().messages().list(userId="me", q=query, maxResults=100, pageToken=page_token).execute()
            messages.extend(results.get("messages", []))
            page_token = results.get("nextPageToken")
            if not page_token or len(messages) >= 300:
                break
    except HttpError as e:
        if not _is_gmail_quota_error(e):
            raise
        print("⚠️ Gmail API per-minute quota reached — using alerts collected so far and continuing ATS scan...")

    def walk(part, out):
        data = (part.get("body") or {}).get("data")
        if data:
            out.append(base64.urlsafe_b64decode(data + "==").decode("utf-8", errors="ignore"))
        for sub in part.get("parts") or []:
            walk(sub, out)

    # Messages parsed by earlier runs are served from the cache (no messages.get call), so repeated scans stay far
    # below Gmail's per-minute "Total Query Cost" quota.
    cache = _load_gmail_scan_cache()
    found_urls, fetched, cached = [], 0, 0

    def record(urls, alert_at):
        for u in urls:
            found_urls.append(u)
            if alert_at and alert_at > GMAIL_URL_DATES.get(u, ""):
                GMAIL_URL_DATES[u] = alert_at

    try:
        for msg_meta in messages:
            if STOP.is_set():
                break
            mid = msg_meta["id"]
            hit = cache.get(mid)
            if hit is not None:
                cached += 1
                record(hit.get("urls") or [], hit.get("at"))
                continue
            if fetched:
                time.sleep(GMAIL_GET_PACING_S)
            msg = service.users().messages().get(userId="me", id=mid, format="full").execute()
            fetched += 1
            bodies = []
            walk(msg.get("payload", {}), bodies)
            try:
                alert_at = datetime.fromtimestamp(int(msg.get("internalDate", "0")) / 1000, timezone.utc).isoformat()
            except (TypeError, ValueError):
                alert_at = None
            urls = list(dict.fromkeys(u for body in bodies for u in extract_urls_from_html(body)))
            record(urls, alert_at)
            cache[mid] = {"urls": urls, "at": alert_at}
    except HttpError as e:
        if not _is_gmail_quota_error(e):
            raise
        print("⚠️ Gmail API per-minute quota reached — using alerts collected so far and continuing ATS scan...")
    finally:
        _save_gmail_scan_cache(cache)

    if cached:
        print(f"Gmail: {fetched} new emails fetched, {cached} already scanned (cached).")
    unique_urls = list(dict.fromkeys(found_urls))
    print(f"Found {len(unique_urls)} unique job URLs across {len(messages)} emails.")
    return unique_urls


# --- 6. Board scrapers ---
def scrape_getro_board(board_name: str, base_url: str, collection_id: str, watchlist: list, cooldowns: dict) -> list:
    """Getro's public search API: one search per target role, with company, locations and created date in one JSON
    call per page, so title, location, age and cooldown are all checked before any job page is fetched."""
    print(f"Searching {board_name} via Getro...")
    items, harvested, seen = [], 0, set()
    try:
        for query in getro_queries():
            page = 0
            while not STOP.is_set():
                r = requests.post(f"https://api.getro.com/api/v2/collections/{collection_id}/search/jobs", headers=JSON_HEADERS,
                                  json={"hitsPerPage": 20, "page": page, "filters": "", "query": query}, timeout=20)
                r.raise_for_status()
                res = r.json()["results"]
                for j in res["jobs"]:
                    org = j.get("organization") or {}
                    company = org.get("name", "")
                    if harvest_board(watchlist, j.get("url") or "", company):
                        harvested += 1
                    if not title_matches(j.get("title", "")):
                        continue
                    if not location_matches(" ".join(j.get("searchable_locations") or j.get("locations") or [])):
                        continue
                    age = compute_age_days(j.get("created_at"))
                    if age is not None and age > MAX_AGE_DAYS:
                        continue
                    if is_locked(company, cooldowns):
                        STATS["jobs_skipped_cooldown_prefetch"] += 1
                        continue
                    url = f"{base_url}/companies/{org.get('slug')}/jobs/{j['id']}-{j.get('slug', '')}"
                    if url in seen:  # the same job can match several role queries
                        continue
                    seen.add(url)
                    items.append({
                        "url": url,
                        "source": board_name, "ats_url": j.get("url") or "", "listing_age": j.get("created_at"),
                    })
                page += 1
                if page * 20 >= res.get("count", 0) or page > 30:
                    break
    except Exception as e:
        print(f"  Error searching {board_name}: {e}")
    print(f"  {len(items)} matching roles to check" + (f"; harvested {harvested} new ATS boards" if harvested else ""))
    return items


def getro_queries() -> list:
    """Search terms for VC job boards: the user's target roles (first 5, deduped)."""
    return list(dict.fromkeys(TARGET_TITLE_KEYWORDS))[:5]


def check_pitango() -> list:
    try:
        requests.get(PITANGO_URL, headers=HEADERS, timeout=10)
        print("Pitango is reachable, but no public job API is known for it yet; skipping.")
    except requests.RequestException:
        print("Pitango (jobs.pitango.co) is unreachable; skipping.")
    return []


def check_shushu_and_jobfox() -> list:
    """Both are checked each run but expose no public job data over plain HTTP, so they contribute nothing."""
    try:
        page = requests.get("https://shushu.sh", headers=HEADERS, timeout=15).text
        if not re.search(r"(comeet|greenhouse|ashbyhq|lever\.co|workable)\.", page):
            print("SHUSHU: no public job listings (talent sign-up only); skipping.")
    except requests.RequestException:
        print("SHUSHU unreachable; skipping.")
    try:
        r = requests.get("https://jobsapi.scalefox.ai/positions?limit=1", headers=JSON_HEADERS, timeout=15)
        if r.status_code in (401, 403):
            print("JobFox: job API requires sign-in; skipping.")
    except requests.RequestException:
        print("JobFox unreachable; skipping.")
    return []


def scrape_secret_tel_aviv() -> list:
    print("Scraping Secret Tel Aviv...")
    jobs = []
    for page in [1, 2, 3]:
        url = f"https://jobs.secrettelaviv.com/page/{page}/?s=Product+Manager"
        try:
            resp = requests.get(url, headers=HEADERS, timeout=20)
            if resp.status_code != 200:
                break
            soup = BeautifulSoup(resp.text, "html.parser")
            for a in soup.find_all("a", href=True):
                href = a["href"]
                if "jobs.secrettelaviv.com/job/" in href:
                    title_text = a.get_text(strip=True)
                    if title_matches(title_text):
                        jobs.append({"url": url_key(href), "source": "Secret Tel Aviv"})
            time.sleep(0.8)
        except Exception as e:
            print(f"Error scraping Secret Tel Aviv page {page}: {e}")
    return jobs


_JOB_LINK_HINT = re.compile(r"/(jobs?|careers?|positions?|openings?|vacanc(y|ies)|o)/|greenhouse\.io|lever\.co|ashbyhq|comeet|workable|/j/", re.I)


def careers_page_links(url: str) -> tuple[list, list]:
    """(job-like links, title-matching links) from a generic careers page, as [{"title", "url"}], absolute URLs."""
    resp = requests.get(url, headers=HEADERS, timeout=20)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")
    job_like, matching, seen = [], [], set()
    for a in soup.find_all("a", href=True):
        href = urljoin(resp.url, a["href"]).split("#")[0]
        text = " ".join(a.get_text(" ", strip=True).split())
        if not href.startswith("http") or href.rstrip("/") == resp.url.rstrip("/") or href in seen or len(text) < 4:
            continue
        seen.add(href)
        link = {"title": text[:140], "url": href}
        if _JOB_LINK_HINT.search(href):
            job_like.append(link)
        if title_matches(text):
            matching.append(link)
    return job_like, matching


def scrape_careers_source(source: dict) -> list:
    """Custom "careers" source: job links on the page whose text matches the target titles -> page items."""
    name = source.get("name") or source.get("url", "")
    print(f"Scanning careers page {name}...")
    try:
        _, matching = careers_page_links(source["url"])
    except Exception as e:
        print(f"  Error reading {name}: {str(e)[:120]}")
        return []
    print(f"  {len(matching)} matching job links")
    return [{"url": l["url"], "source": name, "source_type": "careers"} for l in matching]


def custom_ats_boards(sources: list, watchlist: list) -> list:
    """Enabled custom ATS sources from user_config.json that aren't already in the watchlist (fetched, never persisted)."""
    known = {board_key(e) for e in watchlist}
    boards = []
    for s in sources:
        if s.get("type") in cv_config.ATS_TYPES and s.get("slug"):
            e = {"company": s.get("name") or s["slug"].replace("-", " ").title(), "ats": s["type"], "slug": s["slug"]}
            if s["type"] == "comeet":
                if not s.get("uid"):
                    print(f"  comeet:{s['slug']} has no uid; skipping (re-add it from a Comeet job URL).")
                    continue
                e["uid"] = s["uid"]
            if board_key(e) not in known:
                known.add(board_key(e))
                boards.append(e)
    return boards


# --- 7. Job page fetcher (LinkedIn guest API, Getro, Built In, Secret Tel Aviv) ---
def extract_jobposting_ld(soup) -> dict:
    """Company name and post date from a page's schema.org JobPosting JSON-LD, if it has one."""
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or "")
        except (ValueError, TypeError):
            continue
        items = data if isinstance(data, list) else data.get("@graph", [data]) if isinstance(data, dict) else []
        for item in items:
            if isinstance(item, dict) and item.get("@type") == "JobPosting":
                org = item.get("hiringOrganization") or {}
                name = org.get("name", "") if isinstance(org, dict) else ""
                return {"company": name.strip(), "date_posted": (item.get("datePosted") or "")[:10]}
    return {}


def fetch_and_clean_job_page(url: str, source: str) -> dict | None:
    try:
        li_match = re.search(r"linkedin\.com/jobs/view/(\d+)", url)
        if li_match:
            job_id = li_match.group(1)
            fetch_url = f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{job_id}"
        else:
            fetch_url = url

        resp = requests.get(fetch_url, headers=HEADERS, timeout=15)
        if li_match:
            # LinkedIn throttles by serving a generic login-wall page (or 429) instead of the job card.
            for wait in LINKEDIN_RETRY_WAITS:
                if resp.status_code == 200 and "top-card-layout__title" in resp.text:
                    break
                time.sleep(wait)
                resp = requests.get(fetch_url, headers=HEADERS, timeout=15)
        if resp.status_code != 200:
            SKIPPED.append({"url": url, "source": source, "reason": f"HTTP {resp.status_code}"})
            return None

        html_lower = resp.text.lower()
        dead_marker = next((m for m in DEAD_PAGE_MARKERS if m in html_lower), None)
        if dead_marker:
            SKIPPED.append({"url": url, "source": source, "reason": f"closed/expired: '{dead_marker}'"})
            return None

        soup = BeautifulSoup(resp.text, "html.parser")
        ld = extract_jobposting_ld(soup)  # must run before <script> tags are removed below
        for tag in soup(["script", "style", "nav", "footer", "header", "noscript", "svg"]):
            tag.decompose()

        company = ""
        title = ""
        posted_age = ""

        if li_match:
            t_el = soup.select_one("h2.top-card-layout__title, h1")
            c_el = soup.select_one("a.topcard__org-name-link, span.topcard__flavor")
            age_el = soup.select_one("span.posted-time-ago__text")
            desc_el = soup.select_one("div.show-more-less-html__markup, div.description__text")

            title = t_el.get_text(" ", strip=True) if t_el else ""
            company = c_el.get_text(" ", strip=True) if c_el else ""
            posted_age = age_el.get_text(" ", strip=True) if age_el else ""
            raw_body = desc_el.get_text("\n", strip=True) if desc_el else soup.get_text("\n", strip=True)
        else:
            h1 = soup.find("h1")
            title = h1.get_text(" ", strip=True) if h1 else (soup.title.get_text(" ", strip=True) if soup.title else "")
            og_site = soup.find("meta", property="og:site_name")
            comp_match = re.search(r"/companies/([^/]+)/jobs/", url)
            if "secrettelaviv.com" not in url and ld.get("company"):
                # Structured JobPosting data (Built In, Getro boards, most ATSs) has the real name and date.
                company = ld["company"]
                posted_age = ld.get("date_posted", "")
            elif comp_match:
                company = comp_match.group(1).split("-")[0].replace("_", " ").title()
            elif "secrettelaviv.com" in url:
                stv_lines = [l.strip() for l in soup.get_text("\n").splitlines() if l.strip()]
                for i, line in enumerate(stv_lines):
                    if re.match(r"^\d+ active jobs?$", line, re.I) and i > 0:
                        company = stv_lines[i - 1]
                        break
                m_pub = re.search(r"Published[:\s]+([^\n]+)", soup.get_text("\n"), re.I)
                posted_age = m_pub.group(1).strip() if m_pub else ""
            elif og_site and og_site.get("content"):
                company = og_site["content"]
            raw_body = soup.get_text("\n", strip=True)

        lines = [line.strip() for line in raw_body.splitlines() if line.strip()]
        clean_text = "\n".join(lines)[:TEXT_LIMIT]

        if not title or "sign in" in title.lower() or "user agreement" in title.lower() or len(clean_text) < 150:
            SKIPPED.append({"url": url, "source": source, "reason": "no job content (login wall or empty page)"})
            return None

        # Without a real company name the 180-day cooldown check can't run, so don't pass the job through.
        if li_match and JUNK_COMPANY_PATTERN.match(company.strip()):
            SKIPPED.append({"url": url, "source": source, "reason": f"LinkedIn login wall: company unreadable after retries ({company!r})"})
            return None

        # Secret Tel Aviv shell pages for removed jobs keep the title but lose the company and publish date.
        if "secrettelaviv.com" in url and (not company or not posted_age):
            SKIPPED.append({"url": url, "source": source, "reason": "Secret Tel Aviv page has no company/publish date (removed job)"})
            return None

        return {
            "company": company[:80],
            "title": title[:140],
            "posted_age": posted_age,
            "age_days": compute_age_days(posted_age),
            "url": url,
            "source": source,
            "raw_text": clean_text,
        }
    except Exception:
        return None


# --- 8. Deterministic filtering ---
def prefilter_candidate(job: dict, cooldowns: dict, ignored_urls: set) -> dict | None:
    clean_url = url_key(job["url"])
    if clean_url in ignored_urls:
        return None

    title_lower = job["title"].lower()
    company_lower = job["company"].lower()
    combined = f"{job['company']} {job['title']} {job.get('location', '')} {job['raw_text']}".lower()

    if not title_matches(job["title"]):
        return None

    for giant in EXCLUDED_COMPANIES:
        if re.search(rf"\b{re.escape(giant)}\b", f"{company_lower} {title_lower}"):
            return None

    if not location_matches(combined):
        return None

    if job.get("age_days") is not None and job["age_days"] > MAX_AGE_DAYS:
        SKIPPED.append({"url": job["url"], "source": job["source"], "reason": f"older than {MAX_AGE_DAYS} days ({job['age_days']}d)"})
        return None

    reapply_flag = None
    hit = cooldown_match(job["company"], cooldowns)
    if hit:
        folder_name, days_ago = hit
        if days_ago < COOLDOWN_DAYS:
            return None
        reapply_flag = f"RE-APPLICATION (Folder: {folder_name}, {days_ago} days ago)"

    job["reapply_flag"] = reapply_flag
    job["seniority_flag"] = seniority_flag(job.get("title", ""), job.get("raw_text", ""))
    return job


# --- 9. Cross-source deduplication ---
def _norm_title(title: str) -> str:
    t = re.sub(r"\s+[@|].*$", "", title.lower())          # "Senior PM @ Wiliot | Grove Ventures Job Board"
    t = re.sub(r"[-–—]\s*\d{3,}\b", "", t)                  # requisition numbers: "Senior PM -5713"
    t = re.sub(r"\b(sr\.?)\b", "senior", t)
    return re.sub(r"[^a-z0-9]", "", t)


def _word_overlap(a: str, b: str) -> float:
    """Jaccard similarity of the distinct 4+ letter words in two job texts."""
    wa, wb = (set(re.findall(r"[a-z]{4,}", t[:4000].lower())) for t in (a, b))
    return len(wa & wb) / max(1, len(wa | wb))


# Calibrated on real postings: the same role across sites overlaps 0.40-0.79 (Greenhouse vs Secret Tel Aviv,
# Built In vs Grove); different roles with the same title overlap ~0.20 across sites, and up to ~0.55 on the
# same site because of shared page boilerplate.
CROSS_SOURCE_MIN_OVERLAP = 0.35
SAME_SOURCE_MIN_OVERLAP = 0.85


def dedupe(jobs: list) -> list:
    """Merge postings of the same role: same company + normalized title, and text that overlaps enough
    to be the same posting. A shared generic title alone ("Senior Product Manager") is not enough:
    Taboola, for example, has several different roles with that exact title."""
    kept: list[dict] = []
    for job in jobs:
        key = (normalize_company(job["company"]), _norm_title(job["title"]))
        match, best = None, 0.0
        for k in kept:
            if (normalize_company(k["company"]), _norm_title(k["title"])) != key:
                continue
            # Same website, not same source label: Gmail alerts link to both LinkedIn and Built In.
            same_source = urlparse(k["url"]).netloc == urlparse(job["url"]).netloc
            overlap = _word_overlap(k["raw_text"], job["raw_text"])
            needed = SAME_SOURCE_MIN_OVERLAP if same_source else CROSS_SOURCE_MIN_OVERLAP
            if overlap >= needed and overlap > best:
                match, best = k, overlap
        if not match:
            job.setdefault("also_posted_at", [])
            kept.append(job)
            continue
        # Keep the record with the longer description as primary; remember the other URL.
        primary, other = (job, match) if len(job["raw_text"]) > len(match["raw_text"]) else (match, job)
        merged = {**primary, "also_posted_at": [u for u in [other["url"], *match.get("also_posted_at", []), *job.get("also_posted_at", [])] if u != primary["url"]]}
        if primary["age_days"] is None or (other.get("age_days") is not None and other["age_days"] < primary["age_days"]):
            merged["age_days"], merged["posted_age"] = other.get("age_days"), other.get("posted_age", "")
        kept[kept.index(match)] = merged
    return kept


# --- 10. Main ---
def previous_discoveries() -> dict:
    """{clean url: discovered_at} from the last candidates.json, so discovered_at means "first seen".
    Entries written before discovered_at existed fall back to that file's generated_at."""
    try:
        old = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}
    fallback = old.get("generated_at")
    out = {}
    for c in old.get("candidates", []):
        if isinstance(c, dict) and c.get("url"):
            seen = c.get("discovered_at") or fallback
            if seen:
                out[url_key(c["url"])] = seen
    return out


def annotate_dates(job: dict, discovered: dict, now_iso: str) -> dict:
    """posted_at / discovered_at / source_type (+ alert_at for Gmail-alert jobs) on a candidate."""
    clean = url_key(job["url"])
    if not job.get("posted_at"):
        job["posted_at"] = compute_posted_date(job.get("posted_age")) or (
            (datetime.now(timezone.utc).date() - timedelta(days=job["age_days"])).isoformat() if job.get("age_days") is not None else None)
    job["discovered_at"] = discovered.get(clean) or now_iso
    job["source_type"] = job.get("source_type") or "careers"
    for u in [job["url"], clean, *job.get("also_posted_at", [])]:
        if u in GMAIL_URL_DATES:
            job["alert_at"] = GMAIL_URL_DATES[u]
            break
    return job


def main():
    signal.signal(signal.SIGTERM, _request_stop)
    if not TARGET_TITLE_KEYWORDS:
        print("No target roles set: add the roles you're looking for in Settings → Profile & Master CV, then scan again.")
        print("Nothing was scanned; your existing results are unchanged.")
        return
    start_time = time.time()
    now_iso = datetime.now(timezone.utc).isoformat()
    discovered = previous_discoveries()
    cfg = cv_config.load_user_config()
    sources = cv_config.enabled_sources(cfg)
    disabled = cv_config.disabled_source_ids(cfg)
    enabled_types = {s["type"] for s in sources}
    cooldowns = get_cooldown_companies()
    ignored_urls = load_ignored_jobs()
    watchlist = load_watchlist()
    boards_at_start = len(watchlist)
    print(f"Loaded {len(cooldowns)} company folders for the 180-day cooldown and {len(watchlist)} ATS boards from the watchlist.")
    print(f"Job sources enabled in user_config.json: {len(sources)} ({len(disabled)} disabled).")

    # Gmail alerts: job URLs, plus any company ATS boards they link to.
    email_on = bool(cfg.get("email_enabled"))
    if "gmail" in enabled_types and not email_on:
        print("Email is off in Settings (optional) — skipping job-alert emails; ATS boards are scanned as usual.")
    gmail_urls = fetch_gmail_job_urls() if "gmail" in enabled_types and email_on else []
    for u in gmail_urls:
        harvest_board(watchlist, u)

    # VC boards (Getro search API), harvesting the ATS boards their job links point to.
    getro_items = []
    for s in (s for s in sources if s["type"] == "getro" and s.get("url") and s.get("collection_id")):
        getro_items.extend(scrape_getro_board(s.get("name") or s["url"], s["url"].rstrip("/"), str(s["collection_id"]), watchlist, cooldowns))
    if "pitango" in enabled_types:
        check_pitango()
    if "shushu" in enabled_types:
        check_shushu_and_jobfox()

    save_watchlist(watchlist)
    if len(watchlist) > boards_at_start:
        print(f"Harvested {len(watchlist) - boards_at_start} new ATS boards; watchlist now has {len(watchlist)}.")

    # Company ATS APIs: complete records straight from JSON, no job-page fetches.
    # Harvested boards disabled in user_config.json are skipped; custom ATS sources are added for this run only.
    boards = [e for e in watchlist if board_key(e) not in disabled] + custom_ats_boards(sources, watchlist)
    if len(boards) != len(watchlist):
        print(f"ATS boards this run: {len(boards)} ({sum(board_key(e) in disabled for e in watchlist)} disabled, custom sources added).")
    ats_records = fetch_all_ats(boards, cooldowns)
    save_watchlist(watchlist)  # persist refreshed Comeet tokens
    covered = {board_key(e) for e in boards}

    def covered_by_ats(url: str) -> bool:
        b = ats_board_from_url(url)
        return bool(b and board_key(b) in covered)

    # Job pages still to fetch: Gmail (LinkedIn, Built In, ...), VC boards, Secret Tel Aviv.
    page_items = [{"url": u, "source": "Gmail Alert", "source_type": "email"} for u in gmail_urls if not covered_by_ats(u)]
    page_items += [i for i in getro_items if not covered_by_ats(i.get("ats_url", ""))]
    if "secrettelaviv" in enabled_types:
        page_items += scrape_secret_tel_aviv()
    for s in (s for s in sources if s["type"] == "careers" and s.get("url")):
        page_items += [i for i in scrape_careers_source(s) if not covered_by_ats(i["url"])]

    seen, unique_items = {url_key(r["url"]) for r in ats_records}, []
    for item in page_items:
        u = url_key(item["url"])
        if u not in seen and u not in ignored_urls:
            seen.add(u)
            unique_items.append(item)

    print(f"Fetching {len(unique_items)} job pages...")
    candidates = []
    for record in ats_records:
        checked = prefilter_candidate(record, cooldowns, ignored_urls)
        if checked:
            candidates.append(checked)
    for item in unique_items:
        if STOP.is_set():
            break
        enriched = fetch_and_clean_job_page(item["url"], item["source"])
        if enriched:
            if enriched["age_days"] is None and item.get("listing_age"):
                enriched["age_days"] = compute_age_days(item["listing_age"])
                enriched["posted_at"] = compute_posted_date(item["listing_age"])
            enriched["source_type"] = item.get("source_type") or "careers"
            checked = prefilter_candidate(enriched, cooldowns, ignored_urls)
            if checked:
                candidates.append(checked)
        time.sleep(0.5)

    before = len(candidates)
    candidates = dedupe(candidates)
    merged = before - len(candidates)
    candidates.sort(key=lambda j: (j["age_days"] is None, j["age_days"] if j["age_days"] is not None else 0))
    candidates = [annotate_dates(c, discovered, now_iso) for c in candidates]
    if STOP.is_set():
        # Stopped early: keep the previous scan's results alongside what this run found, so stopping never loses jobs.
        try:
            previous = json.loads(OUTPUT_PATH.read_text(encoding="utf-8")).get("candidates", [])
        except Exception:
            previous = []
        found = {url_key(c["url"]) for c in candidates}
        ignored_now = load_ignored_jobs()
        candidates += [c for c in previous if not c.get("manual") and url_key(c["url"]) not in found | ignored_now
                       and not is_locked(c.get("company", ""), cooldowns)]
    manual = load_manual_candidates(load_ignored_jobs())  # re-read: the dashboard may have changed it mid-scan
    manual_urls = {url_key(c["url"]) for c in manual}
    candidates = manual + [c for c in candidates if url_key(c["url"]) not in manual_urls]
    candidates = dedupe_candidates(candidates)  # never persist two entries with the same job id

    output = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_scanned": len(unique_items) + len(ats_records),
        "candidates_count": len(candidates),
        "duplicates_merged": merged,
        "cooldown_requests_avoided": STATS,
        "candidates": candidates,
        "skipped_count": len(SKIPPED),
        "skipped": SKIPPED,
        "stopped_early": STOP.is_set(),
    }

    OUTPUT_PATH.write_text(json.dumps(output, indent=2, ensure_ascii=False), encoding="utf-8")
    elapsed = round(time.time() - start_time, 1)
    print(f"\n{'Stopped' if STOP.is_set() else 'Done'} in {elapsed}s! Saved {len(candidates)} clean candidates to {OUTPUT_PATH}")
    print(f"Merged {merged} duplicates. Cooldown pre-check skipped {STATS['ats_boards_skipped_cooldown']} ATS boards "
          f"and {STATS['jobs_skipped_cooldown_prefetch']} job pages without any request.")
    if SKIPPED:
        print(f"Skipped {len(SKIPPED)} jobs (closed, expired, too old, or LinkedIn login wall); see 'skipped' in the output.")


# --- 10. Source manager CLI (dashboard "Add Job Source" / "Test Scrape") ---
def _title_case_slug(slug: str) -> str:
    return re.sub(r"[-_.]+", " ", slug).strip().title() or slug


def detect_source(url: str) -> dict:
    """A user_config.json job_sources entry for a careers / ATS URL."""
    url = (url or "").strip()
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    board = ats_board_from_url(url)
    if not board:
        m = re.search(r"comeet\.com/jobs/([a-z0-9\-_]+)/?$", url.split("?")[0], re.I)
        page_html = ""
        try:
            page_html = requests.get(url, headers=HEADERS, timeout=15).text
        except requests.RequestException:
            pass
        if m:  # Comeet company page without the uid in the URL: read it from the page
            uid = re.search(r'"company_uid"\s*:\s*"([0-9A-F]{2}\.[0-9A-F]{3})"', page_html, re.I)
            if not uid:
                return {"ok": False, "error": "Comeet board found, but its company uid isn't in the URL or page. Paste a job URL from that board instead (…/jobs/<company>/<UID>/…)."}
            board = {"ats": "comeet", "slug": m.group(1), "uid": uid.group(1).upper()}
        else:  # a company careers page that embeds an ATS board?
            for href in re.findall(r"https?://[^\s\"'<>]+", page_html):
                found = ats_board_from_url(href)
                if found and (found["ats"] != "comeet" or found.get("uid")):
                    board = found
                    break
    if board:
        source = {"id": f"{board['ats']}:{board['slug'].lower()}", "type": board["ats"], "name": _title_case_slug(board["slug"]),
                  "url": url, "slug": board["slug"], "enabled": True}
        if board.get("uid"):
            source["uid"] = board["uid"]
        return {"ok": True, "source": source}
    parsed = urlparse(url)
    host = parsed.netloc.lower().removeprefix("www.")
    key = (host + parsed.path).rstrip("/")
    name = _title_case_slug(host.split(".")[0] if host.count(".") >= 1 else host)
    return {"ok": True, "source": {"id": f"careers:{key}", "type": "careers", "name": name, "url": url, "enabled": True}}


def _list_board(e: dict) -> list:
    """Every job on an ATS board as [{"title", "location", "url"}] (no detail fetches)."""
    ats, slug = e["ats"], e["slug"]
    if ats == "greenhouse":
        r = requests.get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", headers=JSON_HEADERS, timeout=20)
        r.raise_for_status()
        return [{"title": j.get("title", ""), "location": (j.get("location") or {}).get("name", ""), "url": j.get("absolute_url", "")}
                for j in r.json().get("jobs", [])]
    if ats == "ashby":
        r = requests.get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}", headers=JSON_HEADERS, timeout=20)
        r.raise_for_status()
        return [{"title": j.get("title", ""), "location": j.get("location") or "", "url": j.get("jobUrl", "")}
                for j in r.json().get("jobs", []) if j.get("isListed", True)]
    if ats == "lever":
        r = requests.get(f"https://api.lever.co/v0/postings/{slug}?mode=json", headers=JSON_HEADERS, timeout=20)
        r.raise_for_status()
        return [{"title": j.get("text", ""), "location": ((j.get("categories") or {}).get("location") or ""), "url": j.get("hostedUrl", "")}
                for j in r.json()]
    if ats == "comeet":
        if not e.get("uid"):
            raise RuntimeError("Comeet sources need a uid")
        token = comeet_token(e)
        r = requests.get(f"https://www.comeet.co/careers-api/2.0/company/{e['uid']}/positions", params={"token": token},
                         headers=JSON_HEADERS, timeout=20)
        r.raise_for_status()
        return [{"title": j.get("name", ""), "location": ((j.get("location") or {}).get("name") or ""),
                 "url": j.get("url_active_page") or j.get("url_comeet_hosted_page") or ""} for j in r.json()]
    if ats == "workable":
        r = requests.post(f"https://apply.workable.com/api/v3/accounts/{slug}/jobs", headers=JSON_HEADERS,
                          json={"query": "", "location": [], "department": [], "worktype": [], "remote": []}, timeout=20)
        r.raise_for_status()
        return [{"title": j.get("title", ""), "location": ", ".join(filter(None, [(j.get("location") or {}).get("city"), (j.get("location") or {}).get("country")])),
                 "url": f"https://apply.workable.com/{slug}/j/{j.get('shortcode', '')}/"} for j in r.json().get("results", [])]
    raise RuntimeError(f"Unknown ATS type {ats}")


def test_source(source: dict) -> dict:
    """Dry run of one job source: how many jobs it lists and which titles match the target roles."""
    t = source.get("type", "")
    try:
        if t in cv_config.ATS_TYPES:
            jobs = _list_board({"ats": t, "slug": source.get("slug", ""), "uid": source.get("uid"), "company": source.get("name", "")})
            matching = [j for j in jobs if title_matches(j["title"])]
            return {"ok": True, "type": t, "total": len(jobs), "matching": matching[:10], "matching_count": len(matching)}
        if t == "careers":
            job_like, matching = careers_page_links(source["url"])
            return {"ok": True, "type": t, "total": len(job_like), "matching": [{**l, "location": ""} for l in matching[:10]],
                    "matching_count": len(matching)}
        if t == "getro":
            r = requests.post(f"https://api.getro.com/api/v2/collections/{source['collection_id']}/search/jobs", headers=JSON_HEADERS,
                              json={"hitsPerPage": 20, "page": 0, "filters": "", "query": (getro_queries() or [""])[0]}, timeout=20)
            r.raise_for_status()
            res = r.json()["results"]
            matching = [{"title": j.get("title", ""), "location": ", ".join(j.get("locations") or []), "url": j.get("url") or ""}
                        for j in res["jobs"] if title_matches(j.get("title", ""))]
            return {"ok": True, "type": t, "total": res.get("count", len(res["jobs"])), "matching": matching[:10], "matching_count": len(matching)}
        if t == "secrettelaviv":
            jobs = scrape_secret_tel_aviv()
            return {"ok": True, "type": t, "total": len(jobs), "matching": [{"title": "", "location": "", "url": j["url"]} for j in jobs[:10]],
                    "matching_count": len(jobs)}
        return {"ok": False, "type": t, "total": 0, "matching": [], "error": f'Test Scrape isn\'t available for "{t}" sources; they run during a full scan.'}
    except Exception as e:
        return {"ok": False, "type": t, "total": 0, "matching": [], "error": f"{type(e).__name__}: {str(e)[:200]}"}


def _cli_json(fn, *args):
    """Run a CLI helper with all progress prints sent to stderr, so stdout is exactly one JSON line."""
    with contextlib.redirect_stdout(sys.stderr):
        try:
            result = fn(*args)
        except Exception as e:
            result = {"ok": False, "error": f"{type(e).__name__}: {str(e)[:200]}"}
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "--import-watchlist":
        _cli_json(import_watchlist, sys.argv[2])
    elif len(sys.argv) >= 3 and sys.argv[1] == "--detect-source":
        _cli_json(detect_source, sys.argv[2])
    elif len(sys.argv) >= 3 and sys.argv[1] == "--test-source":
        try:
            _src = json.loads(sys.argv[2])
        except ValueError as e:
            print(json.dumps({"ok": False, "error": f"Invalid source JSON: {e}"}))
            sys.exit(1)
        _cli_json(test_source, _src)
    elif len(sys.argv) > 1:  # unknown flag (e.g. --help): show usage rather than starting a full scan
        print(__doc__)
        sys.exit(0 if sys.argv[1] in ("-h", "--help") else 2)
    else:
        main()
