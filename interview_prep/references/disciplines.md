# Discipline and round guide

Pick the discipline from the profile, and the round from the conversation. The round matters more than the title: the same backend role has completely different preps for the recruiter screen and the system design round.

## Card mix by round (any discipline)

| Round | Cards to emphasize | Cards to keep short or skip |
|---|---|---|
| Recruiter / HR screen | intro, why leaving, why this company, salary framing (as a `core` card) | design, deep technical deep-dives |
| Hiring manager | intro, 2 deep-dives, incident or failure story, how you work with the team | coding |
| Technical / deep-dive | 2–3 deep-dives with "what I'd change", 2–4 `core` concept cards | stories beyond one |
| System design | 1–2 `design` cards, plus terms for every concept they might probe | intro (keep it to 60s) |
| Coding / live | one `core` card: problem-solving habits (clarify → example → brute force → optimize → test aloud), plus patterns to recognize | spoken answers. Practice happens on a coding platform, not here |
| Final / culture / founder | intro, why this company, conflict story, questions about direction | technical depth |

## Backend engineer
- **Categories:** `deepdive` for past systems, `design` for the likely design question, `core` for concepts (consistency, caching, queues, testing, observability), `story` for incident, conflict and why leaving.
- **The design question:** derive it from what the company actually does. Payments → idempotency and ledgers. Marketplace → search and inventory consistency. Messaging → fan-out and ordering. Data platform → ingestion and backfills. Never default to "design Twitter".
- **Design steps (fixed order):** requirements and scale → API → data model → architecture → failure modes → trade-offs. Add "observability" when the role is on-call heavy.
- **Background:** their stack (from the JD, engineering blog, StackShare, job posts), their scale and incident history (status page, postmortems), mapped against the candidate's *deep* vs. *touched* stack from the profile. Add a "refresh before the call" list of 3–6 concepts, each as a term chip, with a 30-minute cap.
- **Calibrate to the interviewer:** a staff or principal engineer probes depth and failure modes. An EM probes ownership, operating, and collaboration. A CTO at a startup probes speed vs. quality judgment.

## Frontend / fullstack
- `deepdive` on a UI system: state management, performance (Core Web Vitals), accessibility.
- `design` card for front-end system design: component architecture, data fetching and caching, rendering strategy.

## Data / ML engineer
- `deepdive` on a pipeline: volume, latency, data quality checks, backfills.
- `design` card: ingestion → storage → transformation → serving, with a failure and re-processing story.

## DevOps / SRE
- `story` cards dominate: incidents, with detect → contain → fix → prevent.
- `design` card: deployment pipeline or observability stack. `core` cards: SLOs and error budgets, capacity planning.

## Engineering manager
- `core` cards: hiring, performance management, delivery predictability, tech debt vs. roadmap.
- `story` cards: a low performer, a team conflict, a missed deadline you owned.
- `design` only if the loop includes it (common for EMs at larger companies).

## Product manager
- `core` cards: prioritization and roadmap, keeping the product horizontal vs. one-off customer requests, working with R&D and QA, adoption metrics, the first 90 days.
- `story` cards: a feature you killed, a hard trade-off, why you're leaving.
- `ai` cards when the role touches AI: data quality, guardrails, evaluation.
- Rarely `design`. Use `deepdive` for a product you took from discovery to production.

## Where to find the material (search these, cite them in the background cards)
- **Company:** engineering blog, public GitHub org, product and API docs, status page and postmortems, recent funding or acquisitions (news, Crunchbase), job posts beyond this one (they reveal the stack and what's being built).
- **Interview process:** Glassdoor and Blind interview reports for round structure and typical questions.
- **Interviewer:** LinkedIn (current title, path, engineering vs. business background), conference talks, blog posts.
- **Study pointers to suggest, not to reproduce:** *Designing Data-Intensive Applications* (Kleppmann), the System Design Primer (GitHub), ByteByteGo, NeetCode patterns for coding rounds.
