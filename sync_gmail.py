#!/usr/bin/env python3
"""
Application-email tracker, stage 1 (zero tokens): find recent emails about companies you applied to.

Providers (user_config.json "email_provider"):
  gmail_oauth  the Gmail connection fetch_jobs.py uses (~/.gmail-mcp). Read-only API calls only.
  imap         any IMAP mailbox (Gmail with an App Password, Outlook = outlook.office365.com), stdlib only.
               Credentials from env: EMAIL_IMAP_HOST (default imap.gmail.com), EMAIL_IMAP_PORT (993),
               EMAIL_ADDRESS, EMAIL_APP_PASSWORD (the dashboard passes them from dashboard/.env.local).
               Strictly read-only: folders are opened with readonly=True and messages fetched with BODY.PEEK[].

Default scan: the last 14 days of the "email_label" label / folder (default INBOX), excluding sent mail,
the job-alert label, spam, trash and (Gmail) the social tab. Keeps only emails matching a tracked company
(status Applied or Interviewing in _tracker_status.json) by:
  - the sender's domain (careers@guesty.com -> Guesty),
  - the company name in the sender name or subject, or
  - the company name in the body of an email from a common ATS sender (Comeet, Greenhouse, Lever, ...).
Emails already classified in an earlier sync (_gmail_sync_state.json, written by the dashboard) are skipped.

Every mode prints exactly one JSON line:
  python3 sync_gmail.py               {"emails": [{id, thread_id, folder, company, from, subject, date, text}],
                                       "scanned": n, "already_processed": n, "tracked": n, "provider", "label"}
  python3 sync_gmail.py --test        {"ok": true, "provider", "email", "label", "label_found", "messages_in_label"?}
  python3 sync_gmail.py --labels      {"labels": [names...]}
  python3 sync_gmail.py --history 90  past job-application emails of the last N days, all mail incl. sent, for the
                                      dashboard's "Import Past Applications" (an LLM extracts the companies there):
                                      {"emails": [{id, from, to, subject, date, text (600 chars), sent}], "scanned": n}
Errors: {"error": "..."} (exit code 1).
"""
from __future__ import annotations  # `X | None` annotations on Python 3.9 (macOS default)

import base64
import email
import hashlib
import html as html_lib
import imaplib
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from email.header import decode_header, make_header
from email.utils import parseaddr, parsedate_to_datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import cv_config  # noqa: E402
from fetch_jobs import CV_DIR, get_gmail_service, normalize_company  # noqa: E402
from google.auth.exceptions import RefreshError  # noqa: E402
from googleapiclient.errors import HttpError  # noqa: E402

TRACKER_PATH = CV_DIR / "_tracker_status.json"
STATE_PATH = CV_DIR / "_gmail_sync_state.json"
LOOKBACK_DAYS = 14
MAX_MESSAGES = 500
HISTORY_MAX_IDS = 1500
HISTORY_KEEP = 200
TEXT_LIMIT = 1000
HISTORY_TEXT_LIMIT = 600
TRACKED_STATUSES = {"Applied", "Interviewing"}

# Sender domains of common applicant tracking systems (the email is "from" the ATS, the company is in the body).
ATS_DOMAINS = (
    "comeet", "greenhouse", "lever.co", "workable", "ashbyhq", "smartrecruiters", "hibob", "bamboohr",
    "breezy", "teamtailor", "myworkday", "workday", "icims", "jobvite", "recruitee", "pinpointhq", "rippling", "gem.com",
)
GENERIC_SUFFIX = re.compile(r"\b(ai|inc|ltd|llc|technologies|technology|tech|labs|io|israel|group|software|hq)\b\.?", re.I)
HISTORY_KEYWORDS = re.compile(
    r"application|applied|applying|thank you for applying|received your application|candidacy|position|interview|"
    r"unfortunately|your (cv|resume|résumé)",
    re.I,
)
SENT_KEYWORDS = re.compile(r"application|\bcv\b|resume|résumé|position", re.I)


class SyncError(Exception):
    pass


def emit(obj):
    print(json.dumps(obj, ensure_ascii=False))


# --- Shared helpers ---

def tracked_companies() -> list:
    """[{folder, company, variants, norm}] for every Applied / Interviewing company in the tracker."""
    try:
        tracker = json.loads(TRACKER_PATH.read_text(encoding="utf-8"))
    except Exception:
        return []
    out = []
    for folder, v in tracker.items():
        status = v if isinstance(v, str) else (v or {}).get("status")
        if status not in TRACKED_STATUSES or not (CV_DIR / folder).is_dir():
            continue
        display = folder.replace("_", " ").strip()
        base = re.sub(r"\.(ai|io|com|co)$", "", display, flags=re.I)  # "nillos.ai" -> "nillos"
        short = GENERIC_SUFFIX.sub("", base).strip(" .-")             # "Korro AI" -> "Korro"
        variants = sorted({x for x in (display, base, short) if len(x) >= 4}, key=len, reverse=True)
        norm = normalize_company(display)
        if variants or len(norm) >= 4:
            out.append({"folder": folder, "company": display, "variants": variants, "norm": norm})
    return out


def word_match(variants: list, text: str) -> bool:
    return any(re.search(rf"(?<![\w]){re.escape(v)}(?![\w])", text, re.I) for v in variants)


def domain_of(address: str) -> str:
    return address.rsplit("@", 1)[-1].lower() if "@" in address else ""


def is_ats(domain: str) -> bool:
    return any(a in domain for a in ATS_DOMAINS)


def domain_matches(norm: str, domain: str) -> bool:
    """careers@guesty.com / guesty.comeet.com / mail.guesty.io -> 'guesty' (labels only, never a substring of a word)."""
    if len(norm) < 4 or not domain:
        return False
    return any(normalize_company(label) == norm for label in domain.split("."))


def clean_text(text: str, is_html: bool) -> str:
    if is_html:
        text = re.sub(r"<(script|style)[\s\S]*?</\1>", " ", text, flags=re.I)
        text = html_lib.unescape(re.sub(r"<[^>]+>", " ", text))
    return re.sub(r"[ \t\r\f\v]+", " ", re.sub(r"\n\s*\n+", "\n", text)).strip()


def to_iso(date_header: str, fallback: datetime | None = None) -> str:
    try:
        return parsedate_to_datetime(date_header).astimezone(timezone.utc).isoformat()
    except Exception:
        return (fallback or datetime.now(timezone.utc)).isoformat()


def load_processed() -> set:
    try:
        return set(json.loads(STATE_PATH.read_text(encoding="utf-8")).get("processed", {}))
    except Exception:
        return set()


def match_company(companies: list, sender: str, subject: str, snippet: str):
    """(company, need_body): match on domain / sender name / subject; ATS mail may need its body."""
    name, address = parseaddr(sender)
    domain = domain_of(address)
    ats = is_ats(domain)
    for c in companies:
        if domain_matches(c["norm"], domain) or word_match(c["variants"], f"{name}\n{subject}"):
            return c, False
        if ats and snippet and word_match(c["variants"], snippet):
            return c, False
    return None, ats


def body_company(companies: list, text: str):
    return next((c for c in companies if word_match(c["variants"], text[:5000])), None)


# --- Gmail (OAuth API) ---

def gmail_service():
    service = get_gmail_service()
    if service is None:
        raise SyncError("Gmail is not connected (no ~/.gmail-mcp/credentials.json).")
    return service


def gmail_labels(service) -> list:
    return service.users().labels().list(userId="me").execute().get("labels", [])


def gmail_label_id(service, name: str) -> str:
    if name.strip().upper() == "INBOX":
        return "INBOX"
    for lab in gmail_labels(service):
        if lab.get("name", "").lower() == name.strip().lower() or lab.get("id", "").lower() == name.strip().lower():
            return lab["id"]
    raise SyncError(f"Label '{name}' not found in Gmail")


def gmail_query_label(name: str) -> str:
    return f'-label:"{name}"' if re.search(r"\s", name) else f"-label:{name}"


def gmail_header(msg: dict, name: str) -> str:
    return next((h["value"] for h in msg.get("payload", {}).get("headers", []) if h["name"].lower() == name.lower()), "")


def gmail_body(payload: dict) -> str:
    """Plain text of a message: text/plain parts first, else stripped text/html."""
    plain, rich = [], []

    def walk(part):
        mime = part.get("mimeType", "")
        data = part.get("body", {}).get("data")
        if data and mime in ("text/plain", "text/html"):
            raw = base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", errors="replace")
            (plain if mime == "text/plain" else rich).append(raw)
        for p in part.get("parts", []) or []:
            walk(p)

    walk(payload)
    return clean_text("\n".join(plain), False) if plain else clean_text("\n".join(rich), True)


# ---------- calendar invites (.ics) ----------
# Interview emails often carry a text/calendar part (Google Calendar, Outlook, ATS schedulers). We only READ it to
# learn the interview time; nothing is ever written to a calendar.
def ics_time(line: str) -> datetime | None:
    """DTSTART/DTEND line -> aware datetime. TZID via zoneinfo, trailing Z = UTC, floating = local. All-day -> None."""
    head, _, value = line.partition(":")
    value = value.strip()
    if "VALUE=DATE" in head.upper() and "VALUE=DATE-TIME" not in head.upper():
        return None
    m = re.fullmatch(r"(\d{8})T(\d{4,6})(Z?)", value)
    if not m:
        return None
    try:
        dt = datetime.strptime(m.group(1) + m.group(2).ljust(6, "0"), "%Y%m%d%H%M%S")
    except ValueError:
        return None
    if m.group(3):
        return dt.replace(tzinfo=timezone.utc)
    tzid = re.search(r"TZID=\"?([^;:\"]+)", head)
    if tzid:
        try:
            from zoneinfo import ZoneInfo
            return dt.replace(tzinfo=ZoneInfo(tzid.group(1).strip()))
        except Exception:
            pass  # Windows-style TZ names: fall back to local time
    return dt.astimezone()


def parse_ics(text: str) -> dict | None:
    """First VEVENT of an invite -> {"start", "end", "summary"} (ISO), or None for cancellations / all-day / junk."""
    if not text or "BEGIN:VEVENT" not in text:
        return None
    lines = re.sub(r"\r?\n[ \t]", "", text).splitlines()  # unfold continuation lines
    if any(ln.strip().upper() == "METHOD:CANCEL" for ln in lines):
        return None
    event, inside = {}, False
    for ln in lines:
        u = ln.upper()
        if u.startswith("BEGIN:VEVENT"):
            inside = True
        elif u.startswith("END:VEVENT"):
            break
        elif inside:
            name = re.split(r"[;:]", u, maxsplit=1)[0]
            if name in ("DTSTART", "DTEND", "SUMMARY", "STATUS") and name not in event:
                event[name] = ln
    if "CANCELLED" in event.get("STATUS", "").upper():
        return None
    start = ics_time(event.get("DTSTART", ""))
    if not start:
        return None
    end = ics_time(event.get("DTEND", "")) or start + timedelta(minutes=45)
    if end <= start:
        end = start + timedelta(minutes=45)
    summary = event.get("SUMMARY", "").partition(":")[2].replace("\\,", ",").strip()
    return {"start": start.isoformat(), "end": end.isoformat(), "summary": summary[:200]}


def gmail_invite(service, mid: str, payload: dict) -> dict | None:
    """Parse a text/calendar part or .ics attachment of a Gmail message (inline data or attachmentId)."""
    found = []

    def walk(part):
        mime = (part.get("mimeType") or "").lower()
        if mime in ("text/calendar", "application/ics") or (part.get("filename") or "").lower().endswith(".ics"):
            found.append(part)
        for p in part.get("parts", []) or []:
            walk(p)

    walk(payload)
    for part in found:
        body = part.get("body", {})
        data = body.get("data")
        try:
            if not data and body.get("attachmentId"):
                data = service.users().messages().attachments().get(userId="me", messageId=mid, id=body["attachmentId"]).execute().get("data")
            if data:
                inv = parse_ics(base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", errors="replace"))
                if inv:
                    return inv
        except Exception:
            continue
    return None


def imap_invite(msg) -> dict | None:
    for part in msg.walk() if msg.is_multipart() else [msg]:
        if part.get_content_type() in ("text/calendar", "application/ics") or (part.get_filename() or "").lower().endswith(".ics"):
            try:
                payload = part.get_payload(decode=True) or b""
                inv = parse_ics(payload.decode(part.get_content_charset() or "utf-8", errors="replace"))
                if inv:
                    return inv
            except Exception:
                continue
    return None


def gmail_date(msg: dict) -> str:
    fallback = datetime.fromtimestamp(int(msg.get("internalDate", "0")) / 1000, timezone.utc)
    return to_iso(gmail_header(msg, "Date"), fallback)


def gmail_list(service, q: str, limit: int, label_ids: list | None = None) -> list:
    ids, page = [], None
    while len(ids) < limit:
        kwargs = {"userId": "me", "q": q, "maxResults": 100, "pageToken": page}
        if label_ids:
            kwargs["labelIds"] = label_ids
        for attempt in range(4):
            try:
                resp = service.users().messages().list(**kwargs).execute()
                break
            except HttpError as e:
                if e.resp.status not in (403, 429, 500, 503) or attempt == 3:
                    raise
                time.sleep(2 ** attempt * 2)
        ids += [m["id"] for m in resp.get("messages", [])]
        page = resp.get("nextPageToken")
        if not page:
            break
    return ids[:limit]


def gmail_batch_get(service, ids: list, **kwargs) -> dict:
    """messages.get for many ids, 25 per HTTP batch. Rate-limited (429 / 403 quota) items are retried with
    backoff instead of being dropped; anything still failing after 4 rounds is skipped."""
    results, pending = {}, list(ids)
    for attempt in range(4):
        failed = []
        for i in range(0, len(pending), 25):
            batch = service.new_batch_http_request()
            for mid in pending[i:i + 25]:
                def cb(_rid, resp, exc, mid=mid):
                    if exc is None:
                        results[mid] = resp
                    elif getattr(getattr(exc, "resp", None), "status", None) in (403, 429, 500, 503):
                        failed.append(mid)
                batch.add(service.users().messages().get(userId="me", id=mid, **kwargs), callback=cb)
            batch.execute()
            time.sleep(0.2)  # stay under the per-user units/second quota
        if not failed:
            break
        pending = failed
        time.sleep(2 ** attempt * 2)
    return results


def gmail_test(cfg: dict) -> dict:
    service = gmail_service()
    profile = service.users().getProfile(userId="me").execute()
    label = cfg["email_label"]
    out = {"ok": True, "provider": "gmail_oauth", "email": profile.get("emailAddress"), "label": label, "label_found": False}
    try:
        lid = gmail_label_id(service, label)
        info = service.users().labels().get(userId="me", id=lid).execute()
        out.update(label_found=True, messages_in_label=info.get("messagesTotal"))
    except SyncError:
        pass
    return out


def gmail_label_names() -> list:
    service = gmail_service()
    labels = gmail_labels(service)
    system = [lab["id"] for lab in labels if lab.get("type") == "system" and lab["id"] in ("INBOX", "IMPORTANT", "STARRED", "SENT", "UNREAD")]
    user = sorted((lab["name"] for lab in labels if lab.get("type") == "user"), key=str.lower)
    return system + user


def gmail_scan(cfg: dict, companies: list, processed: set) -> dict:
    service = gmail_service()
    label = cfg["email_label"]
    lid = gmail_label_id(service, label)
    q = (f"newer_than:{LOOKBACK_DAYS}d -in:sent -in:chats -in:spam -in:trash "
         f"{gmail_query_label(cfg.get('gmail_alerts_label') or 'Jobs_Alerts')} -category:social")
    ids = gmail_list(service, q, MAX_MESSAGES, [lid])
    fresh = [i for i in ids if i not in processed]

    # Pass 1: headers + Gmail's snippet only (cheap), matched against the tracked companies.
    metas = gmail_batch_get(service, fresh, format="metadata", metadataHeaders=["From", "Subject", "Date"])
    matched, need_body = {}, []
    for mid, msg in metas.items():
        c, need = match_company(companies, gmail_header(msg, "From"), gmail_header(msg, "Subject"), html_lib.unescape(msg.get("snippet", "")))
        if c:
            matched[mid] = c
        elif need:
            need_body.append(mid)  # ATS email: the company may only appear in the body

    # Pass 2: full bodies for the matches and for unmatched ATS emails.
    fulls = gmail_batch_get(service, list(matched) + need_body, format="full")
    emails = []
    for mid, msg in fulls.items():
        text = gmail_body(msg.get("payload", {}))
        company = matched.get(mid) or body_company(companies, text)
        if company:
            emails.append({
                "id": mid, "thread_id": msg.get("threadId"), "folder": company["folder"], "company": company["company"],
                "from": gmail_header(msg, "From"), "subject": gmail_header(msg, "Subject"), "date": gmail_date(msg),
                "text": text[:TEXT_LIMIT], "invite": gmail_invite(service, mid, msg.get("payload", {})),
            })
    return {"emails": emails, "scanned": len(ids), "already_processed": len(ids) - len(fresh)}


def gmail_history(cfg: dict, days: int) -> dict:
    service = gmail_service()
    kw = "(application OR applied OR applying OR candidacy OR interview OR resume OR CV OR position OR unfortunately"
    kw += " OR from:(" + " OR ".join(a if "." in a else f"{a}.com" for a in ATS_DOMAINS) + "))"
    q = (f"newer_than:{days}d -in:spam -in:trash -in:chats -category:social -category:promotions "
         f"{gmail_query_label(cfg.get('gmail_alerts_label') or 'Jobs_Alerts')} {kw}")
    ids = gmail_list(service, q, HISTORY_MAX_IDS)
    metas = gmail_batch_get(service, ids, format="metadata", metadataHeaders=["From", "To", "Subject", "Date"])
    # Gmail's search already matched the keywords / ATS senders anywhere in the message, so no local re-filter
    # (re-checking only subject + snippet dropped most real confirmations).
    keep = [(gmail_date(msg), mid, "SENT" in msg.get("labelIds", [])) for mid, msg in metas.items()]
    keep = sorted(keep, reverse=True)[:HISTORY_KEEP]
    fulls = gmail_batch_get(service, [mid for _, mid, _ in keep], format="full")
    emails = []
    for date, mid, sent in keep:
        msg = fulls.get(mid)
        if not msg:
            continue
        emails.append({
            "id": mid, "from": gmail_header(msg, "From"), "to": gmail_header(msg, "To"), "subject": gmail_header(msg, "Subject"),
            "date": date, "text": gmail_body(msg.get("payload", {}))[:HISTORY_TEXT_LIMIT], "sent": sent,
        })
    return {"emails": emails, "scanned": len(ids)}


def history_relevant(sent: bool, subject: str, snippet: str, sender: str) -> bool:
    if sent:
        return bool(SENT_KEYWORDS.search(subject))
    return bool(HISTORY_KEYWORDS.search(f"{subject}\n{snippet}")) or is_ats(domain_of(parseaddr(sender)[1]))


# --- IMAP (read-only) ---

def decode(value) -> str:
    try:
        return str(make_header(decode_header(value or "")))
    except Exception:
        return str(value or "")


def imap_quote(name: str) -> str:
    return '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"'


def imap_connect():
    address, password = os.environ.get("EMAIL_ADDRESS", ""), os.environ.get("EMAIL_APP_PASSWORD", "")
    if not address or not password:
        raise SyncError("IMAP is selected but EMAIL_ADDRESS / EMAIL_APP_PASSWORD are not set (dashboard/.env.local).")
    host = os.environ.get("EMAIL_IMAP_HOST") or "imap.gmail.com"
    port = int(os.environ.get("EMAIL_IMAP_PORT") or 993)
    try:
        conn = imaplib.IMAP4_SSL(host, port)
        conn.login(address, password)
    except (imaplib.IMAP4.error, OSError) as e:
        raise SyncError(f"IMAP login to {host} failed: {e}")
    return conn, address


def imap_folders(conn) -> list:
    """[(name, flags)] from LIST."""
    typ, data = conn.list()
    out = []
    for raw in data or []:
        line = raw.decode("utf-8", errors="replace") if isinstance(raw, bytes) else str(raw)
        m = re.match(r'\((?P<flags>[^)]*)\)\s+(?:"[^"]*"|NIL)\s+(?P<name>.+)$', line)
        if m:
            name = m.group("name").strip()
            if name.startswith('"') and name.endswith('"'):
                name = name[1:-1].replace('\\"', '"').replace("\\\\", "\\")
            out.append((name, m.group("flags")))
    return out


def imap_select(conn, folder: str) -> int:
    typ, data = conn.select(imap_quote(folder), readonly=True)
    if typ != "OK":
        raise SyncError(f"Folder '{folder}' not found in the mailbox")
    try:
        return int(data[0])
    except Exception:
        return 0


def imap_since(days: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%d-%b-%Y")


def imap_fetch(conn, uids: list, spec: str) -> dict:
    """{uid: raw bytes} for a FETCH spec (always BODY.PEEK so nothing is marked read)."""
    out = {}
    for i in range(0, len(uids), 100):
        chunk = b",".join(uids[i:i + 100])
        typ, data = conn.uid("FETCH", chunk, f"({spec})")
        if typ != "OK":
            continue
        for item in data or []:
            if isinstance(item, tuple) and len(item) >= 2:
                m = re.search(rb"UID (\d+)", item[0])
                if m:
                    out[m.group(1)] = item[1]
    return out


def imap_search_uids(conn, days: int, limit: int) -> list:
    typ, data = conn.uid("SEARCH", None, "SINCE", imap_since(days))
    uids = (data[0] or b"").split() if typ == "OK" and data else []
    return uids[-limit:]  # newest last in UID order


def imap_text(msg) -> str:
    plain, rich = [], []
    for part in msg.walk() if msg.is_multipart() else [msg]:
        ctype = part.get_content_type()
        if ctype not in ("text/plain", "text/html") or part.get_filename():
            continue
        try:
            payload = part.get_payload(decode=True) or b""
            text = payload.decode(part.get_content_charset() or "utf-8", errors="replace")
        except Exception:
            continue
        (plain if ctype == "text/plain" else rich).append(text)
    return clean_text("\n".join(plain), False) if plain else clean_text("\n".join(rich), True)


def imap_id(msg, uid: bytes, folder: str) -> str:
    key = (msg.get("Message-ID") or "").strip() or f"{folder}:{uid.decode()}"
    return "imap:" + hashlib.sha1(key.encode("utf-8", errors="replace")).hexdigest()[:16]


HEADER_SPEC = "BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)]"


def imap_test(cfg: dict) -> dict:
    conn, address = imap_connect()
    label = cfg["email_label"]
    out = {"ok": True, "provider": "imap", "email": address, "label": label, "label_found": False}
    try:
        out.update(label_found=True, messages_in_label=imap_select(conn, label))
    except SyncError:
        pass
    conn.logout()
    return out


def imap_label_names() -> list:
    conn, _ = imap_connect()
    names = [n for n, flags in imap_folders(conn) if "\\Noselect" not in flags]
    conn.logout()
    return names


def imap_scan(cfg: dict, companies: list, processed: set) -> dict:
    conn, address = imap_connect()
    label = cfg["email_label"]
    imap_select(conn, label)
    uids = imap_search_uids(conn, LOOKBACK_DAYS, MAX_MESSAGES)
    heads = imap_fetch(conn, uids, HEADER_SPEC)
    matched, need_body, ids, skipped = {}, [], {}, 0
    for uid, raw in heads.items():
        h = email.message_from_bytes(raw)
        mid = imap_id(h, uid, label)
        if mid in processed:
            skipped += 1
            continue
        sender = decode(h.get("From"))
        if parseaddr(sender)[1].lower() == address.lower():
            continue  # your own mail
        ids[uid] = mid
        c, need = match_company(companies, sender, decode(h.get("Subject")), "")
        if c:
            matched[uid] = c
        elif need:
            need_body.append(uid)
    fulls = imap_fetch(conn, list(matched) + need_body, "BODY.PEEK[]")
    conn.logout()
    emails = []
    for uid, raw in fulls.items():
        msg = email.message_from_bytes(raw)
        text = imap_text(msg)
        company = matched.get(uid) or body_company(companies, text)
        if company:
            emails.append({
                "id": ids[uid], "thread_id": None, "folder": company["folder"], "company": company["company"],
                "from": decode(msg.get("From")), "subject": decode(msg.get("Subject")), "date": to_iso(msg.get("Date")),
                "text": text[:TEXT_LIMIT], "invite": imap_invite(msg),
            })
    return {"emails": emails, "scanned": len(heads), "already_processed": skipped}


def imap_history(cfg: dict, days: int) -> dict:
    conn, address = imap_connect()
    folders = imap_folders(conn)
    all_mail = next((n for n, f in folders if "\\All" in f), None)
    sent_box = next((n for n, f in folders if "\\Sent" in f), None) or next((n for n, _ in folders if n.lower() in ("sent", "sent items", "sent mail")), None)
    boxes = [all_mail] if all_mail else [b for b in (cfg["email_label"], sent_box) if b]
    keep, scanned = [], 0
    for box in boxes:
        try:
            imap_select(conn, box)
        except SyncError:
            continue
        uids = imap_search_uids(conn, days, HISTORY_MAX_IDS)
        heads = imap_fetch(conn, uids, HEADER_SPEC)
        scanned += len(heads)
        for uid, raw in heads.items():
            h = email.message_from_bytes(raw)
            sender, subject = decode(h.get("From")), decode(h.get("Subject"))
            sent = box == sent_box or parseaddr(sender)[1].lower() == address.lower()
            if history_relevant(sent, subject, "", sender):
                keep.append((to_iso(h.get("Date")), box, uid, sent))
    keep = sorted(keep, reverse=True)[:HISTORY_KEEP]
    emails, seen = [], set()
    for box in {b for _, b, _, _ in keep}:
        imap_select(conn, box)
        fulls = imap_fetch(conn, [u for _, b, u, _ in keep if b == box], "BODY.PEEK[]")
        for date, b, uid, sent in keep:
            if b != box or uid not in fulls:
                continue
            msg = email.message_from_bytes(fulls[uid])
            mid = imap_id(msg, uid, box)
            if mid in seen:
                continue  # the same message in two folders (e.g. INBOX and Sent)
            seen.add(mid)
            emails.append({
                "id": mid, "from": decode(msg.get("From")), "to": decode(msg.get("To")),
                "subject": decode(msg.get("Subject")), "date": date, "text": imap_text(msg)[:HISTORY_TEXT_LIMIT], "sent": sent,
            })
    conn.logout()
    emails.sort(key=lambda e: e["date"], reverse=True)
    return {"emails": emails, "scanned": scanned}


# --- Entry point ---

def main():
    # Expired/revoked token (invalid_grant) can surface on any Gmail call; give the dashboard an actionable message.
    try:
        return _main()
    except RefreshError as e:
        raise SyncError("Gmail OAuth token expired — re-run: npx @gongrzhe/server-gmail-autoauth-mcp auth") from e


def _main():
    cfg = cv_config.load_user_config()
    cfg["email_label"] = (cfg.get("email_label") or "INBOX").strip() or "INBOX"
    imap = cfg.get("email_provider") == "imap"
    args = sys.argv[1:]

    if "--test" in args:
        emit(imap_test(cfg) if imap else gmail_test(cfg))
        return 0
    if "--labels" in args:
        emit({"labels": imap_label_names() if imap else gmail_label_names()})
        return 0
    if not cfg.get("email_enabled"):
        # Optional feature, switched off: report it as a clean skip rather than a failure (--test/--labels above still work).
        emit({"skipped": True, "reason": "Email sync is off (it's optional: ATS job boards work without email). Turn it on in Settings → Email Inbox Sync.", "emails": [], "provider": "imap" if imap else "gmail_oauth"})
        return 0
    if "--history" in args:
        i = args.index("--history")
        days = int(args[i + 1]) if i + 1 < len(args) and args[i + 1].isdigit() else 90
        emit(imap_history(cfg, days) if imap else gmail_history(cfg, days))
        return 0

    companies = tracked_companies()
    processed = load_processed()
    result = imap_scan(cfg, companies, processed) if imap else gmail_scan(cfg, companies, processed)
    result["emails"].sort(key=lambda e: e["date"])
    emit({**result, "tracked": len(companies), "provider": "imap" if imap else "gmail_oauth", "label": cfg["email_label"]})
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SyncError as e:
        emit({"error": str(e)})
        sys.exit(1)
    except Exception as e:  # report as JSON so the dashboard can show it
        emit({"error": f"{type(e).__name__}: {e}"})
        sys.exit(1)
