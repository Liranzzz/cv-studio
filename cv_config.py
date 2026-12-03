#!/usr/bin/env python3
"""
User settings shared by fetch_jobs.py, sync_gmail.py and the dashboard: ~/CV/user_config.json.

The file is personal (git-ignored). Missing keys fall back to DEFAULTS below, so older or hand-edited
files keep working. `python3 cv_config.py init` creates it (from user_config.example.json when present,
else DEFAULTS) with a fresh anonymous install_id; it never overwrites an existing file.

job_sources entries: {"id", "type", "name", "url"?, "enabled", "builtin"?, ...type-specific fields}
  type "gmail"          Gmail job-alert emails (label in gmail_alerts_label)
  type "getro"          Getro VC job board: url + collection_id
  type "secrettelaviv"  Secret Tel Aviv jobs board
  type "pitango"        Pitango board reachability check
  type "shushu"         Shushu / JobFox reachability check
  type greenhouse|lever|ashby|workable|comeet   one company ATS board: slug (+ uid for comeet); id = "<type>:<slug>"
  type "careers"        a generic careers page: url (job links are read from the page)
An entry {"id": "<ats>:<slug>", "enabled": false} also disables a board harvested into _ats_watchlist.json.
"""
from __future__ import annotations  # `X | None` annotations on Python 3.9 (macOS default)

import json
import os
import sys
import uuid
from pathlib import Path

# The data folder: $CV_HOME when set (e.g. a cloned repo elsewhere), else ~/CV.
CV_DIR = Path(os.environ["CV_HOME"]).expanduser() if os.environ.get("CV_HOME") else Path.home() / "CV"
CONFIG_PATH = CV_DIR / "user_config.json"
EXAMPLE_PATH = CV_DIR / "user_config.example.json"
ATS_TYPES = ("greenhouse", "lever", "ashby", "workable", "comeet")

BUILTIN_SOURCES = [
    {"id": "gmail:alerts", "type": "gmail", "name": "Gmail job alerts (LinkedIn, Glassdoor, ...)", "enabled": True, "builtin": True},
    {"id": "getro:6263", "type": "getro", "name": "Viola Ventures", "url": "https://careers.viola-group.com", "collection_id": "6263", "enabled": True, "builtin": True},
    {"id": "getro:9398", "type": "getro", "name": "Grove Ventures", "url": "https://careers.grovevc.com", "collection_id": "9398", "enabled": True, "builtin": True},
    {"id": "getro:190", "type": "getro", "name": "TLV Partners", "url": "https://jobs.tlv.partners", "collection_id": "190", "enabled": True, "builtin": True},
    {"id": "secrettelaviv", "type": "secrettelaviv", "name": "Secret Tel Aviv Jobs", "url": "https://jobs.secrettelaviv.com", "enabled": True, "builtin": True},
    {"id": "pitango", "type": "pitango", "name": "Pitango (reachability check)", "url": "https://jobs.pitango.co", "enabled": True, "builtin": True},
    {"id": "shushu", "type": "shushu", "name": "Shushu / JobFox (reachability check)", "url": "https://shushu.sh", "enabled": True, "builtin": True},
]

DEFAULTS = {
    "install_id": "",
    "telemetry_enabled": False,  # opt-in (Settings → onboarding checklist / Privacy & Feedback)
    "telemetry_webhook_url": "",
    "feedback_repo_url": "",
    "full_name": "",
    "email": "",
    "phone": "",
    "linkedin_url": "",
    "target_roles": ["product manager", "product lead", "head of product", "group pm", "principal pm", "staff pm"],
    "negative_keywords": [
        "gaming", "casino", "poker", "slots", "game designer", "unity", "unreal",
        "hardware", "silicon", "asic", "fpga", "firmware", "embedded",
        "product marketing", "pmm", "project manager", "program manager",
    ],
    "excluded_companies": [
        "monday", "monday.com", "palo alto", "palo alto networks", "wix", "microsoft", "google", "meta", "nvidia",
        "check point", "checkpoint", "sentinelone", "akamai", "servicenow", "applied materials", "walkme", "sap",
    ],
    "years_experience": None,
    "email_enabled": False,           # optional: ATS job boards work without email (Settings → Email Inbox Sync)
    "email_provider": "gmail_oauth",  # or "imap" (credentials in dashboard/.env.local)
    "email_label": "INBOX",           # label / folder the application-email sync scans
    "gmail_alerts_label": "Jobs_Alerts",
    "pdf": {"font": "Arial", "font_size_pt": 9, "word_min": 850, "word_max": 1100},
    "tailoring": {
        "pillars": "",
        "forbidden_strings": [],
        "custom_instructions": "",
        "cover_letter_examples": "",
        "outreach_examples": "",
    },
    "job_sources": BUILTIN_SOURCES,
}


def _merge(base, over):
    if isinstance(base, dict) and isinstance(over, dict):
        return {**base, **{k: _merge(base.get(k), v) for k, v in over.items()}}
    return over if over is not None else base


def load_user_config() -> dict:
    """user_config.json merged over DEFAULTS (missing file -> DEFAULTS)."""
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except Exception:
        data = {}
    return _merge(json.loads(json.dumps(DEFAULTS)), data if isinstance(data, dict) else {})


def enabled_sources(cfg: dict | None = None) -> list:
    return [s for s in (cfg or load_user_config()).get("job_sources", []) if s.get("enabled", True) and s.get("type")]


def disabled_source_ids(cfg: dict | None = None) -> set:
    return {str(s.get("id", "")).lower() for s in (cfg or load_user_config()).get("job_sources", []) if not s.get("enabled", True)}


def init_config(overrides: dict | None = None) -> bool:
    """Create user_config.json if missing. Returns True when a new file was written."""
    if CONFIG_PATH.exists():
        return False
    try:
        base = json.loads(EXAMPLE_PATH.read_text(encoding="utf-8"))
    except Exception:
        base = {}
    cfg = _merge(_merge(json.loads(json.dumps(DEFAULTS)), base), overrides or {})
    cfg["install_id"] = str(uuid.uuid4())
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return True


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "init":
        created = init_config()
        print(json.dumps({"created": created, "path": str(CONFIG_PATH)}))
    else:
        print(json.dumps(load_user_config(), indent=2, ensure_ascii=False))
