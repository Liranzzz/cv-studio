#!/usr/bin/env python3
"""Validate a prep JSON file and inject it into assets/template.html.

Usage: python3 build.py <prep.json> <output.html>
Exit code 1 (and no output file) if validation fails.
"""
import json
import re
import sys
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parent.parent / "assets" / "template.html"
CATS = {"frame", "core", "deepdive", "design", "story", "ai"}
BADGES = {"verified", "hypothesis", "mixed"} | CATS
KINDS = {"thought", "design", "questions", "ready"}
LANGS = ("en", "he", "de", "fr", "es", "nl", "pt")  # template UI strings exist for he/en; others use the English UI
TERM_RE = re.compile(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]")


def strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, list):
        for x in obj:
            yield from strings(x)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k != "terms":
                yield from strings(v)


def validate(d):
    errs, warns = [], []
    meta = d.get("meta", {})
    for k in ("id", "lang", "dir", "title", "brand", "sub"):
        if not meta.get(k):
            errs.append(f"meta.{k} is missing")
    if meta.get("id") and not re.fullmatch(r"[a-z0-9-]+", meta["id"]):
        errs.append("meta.id must be a lowercase slug (company-role), e.g. 'top-solutions-nemala-pm'")
    if meta.get("lang") not in LANGS:
        errs.append(f"meta.lang must be one of {', '.join(LANGS)}")
    if meta.get("dir") not in ("rtl", "ltr"):
        errs.append("meta.dir must be 'rtl' or 'ltr'")

    bg, iv = d.get("background", []), d.get("interview", [])
    if not bg:
        errs.append("background[] is empty")
    if not iv:
        errs.append("interview[] is empty")

    ids = [s.get("id") for s in bg + iv]
    dup = {i for i in ids if ids.count(i) > 1}
    if dup:
        errs.append(f"duplicate section ids: {sorted(dup)}")
    for i in ids:
        if not i or not re.fullmatch(r"[a-z0-9-]+", i):
            errs.append(f"bad section id: {i!r}")

    for s in bg:
        for k in ("nav", "title", "blocks"):
            if not s.get(k):
                errs.append(f"background '{s.get('id')}': missing {k}")
        if s.get("badge", {}).get("type") not in BADGES:
            errs.append(f"background '{s.get('id')}': badge.type must be one of {sorted(BADGES)}")
        for b in s.get("blocks", []):
            if b.get("type") == "diagram":
                if not b.get("nodes"):
                    errs.append(f"background '{s.get('id')}': diagram without nodes")
                for n in b.get("nodes", []):
                    if n.get("color") and n["color"] not in CATS:
                        errs.append(f"background '{s.get('id')}': node color must be one of {sorted(CATS)}")

    kinds = [c.get("kind", "thought") for c in iv]
    for c in iv:
        cid, kind = c.get("id"), c.get("kind", "thought")
        if c.get("category") not in CATS:
            errs.append(f"interview '{cid}': category must be one of {sorted(CATS)}")
        if kind not in KINDS:
            errs.append(f"interview '{cid}': kind must be one of {sorted(KINDS)}")
        for k in ("tag", "tile", "title"):
            if not c.get(k):
                errs.append(f"interview '{cid}': missing {k}")
        if kind == "thought":
            if not c.get("action"):
                errs.append(f"interview '{cid}': missing action line")
            if not c.get("spoken"):
                errs.append(f"interview '{cid}': missing spoken[]")
            if len(c.get("spoken", [])) > 5:
                warns.append(f"interview '{cid}': {len(c['spoken'])} spoken paragraphs (aim for 2-4)")
            if not c.get("anchors"):
                warns.append(f"interview '{cid}': no recall anchors")
        if kind == "design":
            if not c.get("prompt"):
                errs.append(f"interview '{cid}': design card needs a prompt (the likely design question)")
            steps = c.get("steps", [])
            if not 4 <= len(steps) <= 7:
                errs.append(f"interview '{cid}': design card needs 4-7 steps")
            for st in steps:
                if not st.get("label") or not st.get("body"):
                    errs.append(f"interview '{cid}': every design step needs label and body[]")
        if kind == "questions" and not 2 <= len(c.get("items", [])) <= 5:
            errs.append(f"interview '{cid}': questions card needs 2-5 items")
        if kind == "ready" and len(c.get("items", [])) != 5:
            errs.append(f"interview '{cid}': readiness gate needs exactly 5 items")
        if c.get("badge") and c["badge"].get("type") not in BADGES:
            errs.append(f"interview '{cid}': bad badge.type")
    if kinds.count("ready") != 1:
        errs.append("need exactly one interview card with kind 'ready'")
    elif kinds[-1] != "ready":
        errs.append("the 'ready' card must be the last interview card")
    if kinds.count("questions") != 1:
        errs.append("need exactly one interview card with kind 'questions'")

    terms = d.get("terms", {})
    used = set()
    for s in strings(d):
        used.update(t.strip() for t in TERM_RE.findall(s))
        if re.search(r"<\s*svg|<\s*script|<\s*/?\s*(div|span|p)\b", s, re.I):
            errs.append(f"raw HTML found in content (use mini-markup instead): {s[:60]!r}")
    for t in sorted(used - set(terms)):
        errs.append(f"term [[{t}]] has no entry in terms{{}}")
    for t in sorted(set(terms) - used):
        warns.append(f"term '{t}' is defined but never used")
    for t, v in terms.items():
        for k in ("simple", "analogy", "relevance"):
            if not v.get(k):
                errs.append(f"term '{t}': missing {k}")

    em = d.get("emergency", {})
    if not em.get("steps") or not em.get("core"):
        errs.append("emergency needs steps[] and core")
    return errs, warns


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    errs, warns = validate(data)
    for w in warns:
        print("WARN ", w)
    for e in errs:
        print("ERROR", e)
    if errs:
        print(f"\n{len(errs)} error(s). Nothing written.")
        sys.exit(1)
    payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    html = TEMPLATE.read_text(encoding="utf-8")
    marker = "/*__PREP_DATA__*/"
    assert html.count(marker) == 1, "template marker missing"
    Path(sys.argv[2]).write_text(html.replace(marker, payload), encoding="utf-8")
    print(f"OK  {sys.argv[2]}  ({len(data['background'])} background, {len(data['interview'])} interview cards, {len(data.get('terms', {}))} terms)")


if __name__ == "__main__":
    main()
