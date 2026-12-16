---
name: interview-prep-workspace
description: Builds a dark-mode, offline HTML interview prep workspace (iPad or laptop) with company/interviewer research, a color-coded quick-recall tile deck, fullscreen teleprompter cards, system-design walkthroughs, term chips with a pinnable Vault, an emergency card and a readiness gate. Use when the user has an upcoming interview, a callback, or shares a JD, company, or interviewer to prepare for. Works for any discipline (backend, frontend, data, SRE, EM, PM).
---

# Interview Prep Workspace

Produces one self-contained HTML file the candidate keeps open during the interview.

**How consistency is guaranteed:** `assets/template.html` holds all CSS and JS and is never edited. Each run writes **only a content JSON file**. `scripts/build.py` validates the JSON and injects it into the template. The worked example `assets/example-backend.json` is the quality bar: read it in full before writing.

## Inputs

| | Input | If missing |
|---|---|---|
| **Must have** (ask if absent) | Job description (pasted text or link) | Search for the posting; if not found, ask. Don't build without it |
| | Company name and role title | Ask |
| | Round type (recruiter / hiring manager / technical / system design / coding / final) | Ask. It decides the card mix |
| | Candidate stories with real numbers (profile or CV) | Ask for 3. Never invent them |
| **Strongly helps** | CV | Use the profile and conversation instead |
| | Interviewer name(s), ideally a LinkedIn link | Build the interviewer section from the role title and say it's a hypothesis |
| | Date, time, format (Zoom / on-site / panel) | Leave the readiness-gate time generic |
| | Notes from earlier rounds (what was asked, what landed) | Skip |
| **The skill finds itself** (web search) | Company product, customers, stack, scale, funding/news, engineering blog, postmortems, interview reports, interviewer background | Mark anything unverified as hypothesis. Never fill gaps from memory as if verified |

If the first message has only a company name, reply with one short message listing the missing **must-haves**, then wait.

## Workflow

1. **Load the candidate.** Read `references/candidate-profile.md`. Fields still shown as `<...>` are unfilled. Look for those facts in the conversation, attached CV, project files, or memory. Ask once, in one short message, only for what's missing and essential: stories with numbers, discipline, and interview language. Suggest the candidate keeps a filled profile in a Claude Project so they're never asked again.
2. **Pin down the interview:** company, role, JD, interviewer name(s) and titles, **round type** (recruiter / hiring manager / technical / system design / coding / final), format, date and time.
3. **Read** `references/disciplines.md` for the discipline and round. It sets the card mix.
4. **Research** with web search: the company (product, customers, stack, scale, incidents or postmortems, recent funding or news), the interview process (Glassdoor and Blind reports), and the interviewer (LinkedIn path, talks). Label every fact as verified or as your hypothesis.
5. **Read** `assets/example-backend.json`.
6. **Write** `<company>-<role>.json` in the working directory, following the schema and rules below.
7. **Build:** `python3 scripts/build.py <file>.json "<Company> <Role> Prep.html"`. Fix every ERROR and rebuild. Fix WARNs unless there's a reason not to.
8. **Deliver** the HTML as a file (it's used offline). Then write 3 sentences: the strongest card, what to rehearse out loud tonight, and the one line to remember tomorrow.

## Content rules

- **Candidate facts are sacred.** Every number, company, technology, date and outcome about the candidate comes from the profile, CV, or their own words. Never invent, round up, or upgrade a fact. Never claim depth in a technology the profile lists as "used but not deep". Technical interviewers will drill into it.
- **Every card opens with an `action` line (🎯):** one sentence saying what to make the interviewer see, and how. Write instructions, not analysis. Not "he's checking if you understand X", but "show X by telling the part where Y".
- **Phrase guidance as what to do.** No "don't" lists or "mistakes to avoid" sections.
- **Spoken lines are first person, with action verbs** (built, led, designed, found, decided, fixed). No self-assessments ("I'm really strong at..."), no buzzwords. 2–4 paragraphs per card, in quotation marks, in the interview's language. Each story ends with a result and, where honest, "what I'd change".
- **Anchors** (`==...==`) mark the 3–6 phrases that carry the answer. Recall `anchors[]` hold 3 shards of 2–6 words each.
- **Calibrate to the interviewer and the round** (see `references/disciplines.md`).

## Required structure

**`background[]`** (sidebar, 3–6 sections):
1. The real shape of the role, with a `diagram` (e.g. build vs. operate split).
2. The interviewer: verified facts plus "how to talk with them" as action bullets.
3. Company, product and stack: verified facts with sources.
4. What's hypothesis (scale problems, likely design question, strategic direction): `mixed` badge, with ✅ verified and 🔶 hypothesis cards.
5. Fit map (`diagram`): candidate vs. role. For technical roles, add a "refresh before the call" list of 3–6 concepts as term chips, capped at 30 minutes.

**`interview[]`** (top tile deck and fullscreen order; order = likely speaking order):
- `frame` intro card is **always first**.
- The card mix from the disciplines guide: `core`, `deepdive`, `design`, `story`, `ai`.
- These must be covered somewhere: why this company/role, why you're leaving (`story`), a failure or incident you owned, a hard trade-off, why you over other candidates.
- `frame` + `kind: "questions"`: 3 questions for the interviewer that show real interest in their problems (2–5 allowed).
- `frame` + `kind: "ready"`: **last card**, exactly 5 checklist items. When all 5 are ticked, prep is done. Say so, and nothing more.

**`terms{}`:** every domain term, acronym, or concept the interviewer may use gets a `[[chip]]` the first time it appears in a section. Each term needs `simple`, `analogy` (from everyday life), and `relevance` (why it matters with *this* interviewer). Usually 6–12 terms.

**`emergency`:** 4 `steps` (breathe → stall line → pause → start from one true thing and bridge to a named story) and a one-sentence `core` (the positioning line from the profile).

## Schema

```
meta:   id (lowercase slug company-role; namespaces saved state), lang "en"|"he"|"de"|"fr"|"es"|"nl"|"pt", dir "rtl"|"ltr",
        title, brand, sub (round · format · time · interviewer), optional: deckTitle, bgGroupLabel,
        legend{frame,core,deepdive,design,story,ai} to rename categories for this interview
emergency: { steps[4], core }
background[]: { id, nav, badge{type,text}, title, blocks[] }
   block: { type:"card", h3?, paragraphs?[], bullets?[] } | { type:"diagram", nodes[{title, body, color?}] }
interview[]: { id, category, tag, tile, title, badge?, kind? (default "thought") }
   thought:   action, spoken[], anchors[], extra?[{summary, body[]}]   ← extra = likely follow-ups, collapsed
   design:    action, prompt, steps[4-7]{label, body[]}, anchors[], extra?
   questions: items[{h3, spoken[], extra?}]
   ready:     intro?[], items[5]{strong, text}, done?
terms: { "<Term>": {simple, analogy, relevance} }
category / node color: frame | core | deepdive | design | story | ai
badge.type: verified | hypothesis | mixed | any category
```

**Mini-markup** in any string (no raw HTML): `[[Term]]` or `[[Term|shown text]]` makes a term chip, `==phrase==` an anchor in the card's color, `**bold**` bold, `` `code` `` inline code. In RTL files, English runs are isolated automatically, so mixed Hebrew/English can be written naturally.

## Language

Hebrew interview → `lang: "he", dir: "rtl"`. English interview → `"en"`, `"ltr"`. German, French, Spanish, Dutch or Portuguese → `"de"` / `"fr"` / `"es"` / `"nl"` / `"pt"`, `"ltr"` (the page's controls stay in English for these). If the UI language in the profile differs from the interview language, the UI follows the profile and spoken lines follow the interview.
