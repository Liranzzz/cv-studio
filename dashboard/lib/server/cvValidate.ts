/**
 * Zero-token checks that keep a tailored CV inside the master CV's "closed world" (no AI calls here).
 *  a) the "## " section headings match Master_CV.md exactly, in order
 *  b) every role header ("### Company | Title | Dates") is kept verbatim, in order, none dropped or added
 *  c) every number in the tailored CV exists in the master (400K = 400,000; 1.5M = 1.5 million; "three" = 3)
 *  d) experience bullets, and bullets under an Achievements / Highlights section, carry a **bold** metric / outcome
 * A CV written in another language than English (`translated`) has translated headings, so a) and b) compare structure
 * instead of wording: the same number of sections, and every role's company and dates in order. c) and d) are unchanged.
 */

export type CvSkeleton = { headings: string[]; roles: string[] };

const ROLE_RE = /^###\s+(.+\|.+\|.*\b(?:19|20)\d{2}\b.*)$/;

/** A "## " section whose bullets are synthesized per job and must be bolded, e.g. "KEY ACHIEVEMENTS", "Selected Highlights". */
export const ACHIEVEMENTS_RE = /achievement|highlight/i;

/** The locked skeleton: top-level "## " headings and role header lines, in document order. */
export function cvSkeleton(md: string): CvSkeleton {
  const lines = stripComments(md).split("\n").map((l) => l.trimEnd());
  return {
    headings: lines.filter((l) => /^##\s+\S/.test(l) && !l.startsWith("###")).map((l) => l.replace(/^##\s+/, "").trim()),
    roles: lines.flatMap((l) => (ROLE_RE.test(l) ? [l.replace(/^###\s+/, "").trim()] : [])),
  };
}

const stripComments = (md: string) => md.replace(/<!--[\s\S]*?-->/g, "");

// ---- numbers ----
const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000, million: 1e6, dozen: 12, half: 0.5,
};
const MULT: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

// A standalone number (not part of a word like "B2B" or "Web3"), with an optional magnitude suffix.
const NUM_RE = /(?<![\p{L}\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?:\s?(k|m|mm|b|bn)(?![\p{L}])|\s(thousand|million|billion)\b)?(?![\p{L}\d])/giu;

export type NumberToken = { raw: string; value: number; base: number };

export function numbersIn(text: string): NumberToken[] {
  const out: NumberToken[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const base = Number(m[1].replace(/,/g, ""));
    const mult = MULT[(m[2] ?? m[3] ?? "").toLowerCase()] ?? 1;
    out.push({ raw: m[0].trim(), value: base * mult, base });
  }
  return out;
}

/** Every numeric value stated in the master (digits with magnitudes, plus number words). */
function groundedValues(master: string): Set<number> {
  const values = new Set<number>([0, 1]);
  for (const n of numbersIn(master)) {
    values.add(n.value);
    values.add(n.base);
  }
  for (const w of master.toLowerCase().match(/\b[a-z]+\b/g) ?? []) if (w in WORDS) values.add(WORDS[w]);
  return values;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-9;

export function ungroundedNumbers(master: string, generated: string): string[] {
  const values = [...groundedValues(master)];
  const bad = new Set<string>();
  for (const n of numbersIn(stripComments(generated))) {
    if (!values.some((v) => near(n.value, v) || near(n.base, v))) bad.add(n.raw);
  }
  return [...bad];
}

/** Bullets inside role sections, or under an Achievements / Highlights "## " section, that lack a **bold** highlight. */
/** `achievementsIndex`: for a translated CV, the position of the master's Achievements section among the "## " headings. */
export function bulletsWithoutBold(generated: string, achievementsIndex = -1): string[] {
  const missing: string[] = [];
  let inRole = false;
  let inAchievements = false;
  let h2 = -1;
  for (const line of stripComments(generated).split("\n")) {
    if (/^#\s/.test(line)) inRole = inAchievements = false;
    else if (/^##\s/.test(line)) {
      inRole = false;
      h2 += 1;
      inAchievements = ACHIEVEMENTS_RE.test(line) || h2 === achievementsIndex;
    } else if (/^###\s/.test(line)) inRole = ROLE_RE.test(line.trimEnd()); // a ### sub-heading stays inside its ## section
    else if ((inRole || inAchievements) && /^\s*[-*+]\s+\S/.test(line) && !/\*\*[^*]+\*\*/.test(line)) missing.push(line.trim().replace(/^[-*+]\s+/, "").slice(0, 90));
  }
  return missing;
}

export type CvValidation = { ok: boolean; violations: string[] };

/** "Company | Title | 2022-2026" -> "Company | 2022-2026": what must survive translation unchanged. */
const roleKey = (r: string) => {
  const parts = r.split("|").map((p) => p.trim());
  return `${parts[0]} | ${parts[parts.length - 1]}`;
};

export function validateTailoredCv(masterMd: string, generatedMd: string, opts: { translated?: boolean } = {}): CvValidation {
  const violations: string[] = [];
  const want = cvSkeleton(masterMd);
  const got = cvSkeleton(generatedMd);

  if (opts.translated) {
    if (want.headings.length !== got.headings.length) {
      violations.push(`Keep exactly ${want.headings.length} top-level "## " sections, one per master section, in this order (translated): ${want.headings.map((h) => `"${h}"`).join(", ")}. Found ${got.headings.length}.`);
    }
    if (want.roles.length) {
      const w = want.roles.map(roleKey);
      const g = got.roles.map(roleKey);
      const missing = want.roles.filter((r, i) => !g.includes(w[i]));
      if (missing.length) violations.push(`Role headers missing, or with a changed company name or dates (keep those verbatim): ${missing.map((r) => `"### ${r}"`).join("; ")}.`);
      else if (g.join("\n") !== w.join("\n")) violations.push("Roles must stay exactly the master CV's roles, in its reverse-chronological order.");
    }
    const numbers = ungroundedNumbers(masterMd, generatedMd);
    if (numbers.length) violations.push(`Numbers that do not appear in the master CV (remove them or use the master's exact figures): ${numbers.join(", ")}.`);
    const unbolded = bulletsWithoutBold(generatedMd, want.headings.findIndex((h) => ACHIEVEMENTS_RE.test(h)));
    if (unbolded.length) violations.push(`Experience / achievement bullets missing their **bold** key metric/outcome: ${unbolded.map((b) => `"${b}"`).join("; ")}.`);
    return { ok: violations.length === 0, violations };
  }

  if (want.headings.join("\n") !== got.headings.join("\n")) {
    violations.push(
      `Section headings must be exactly, in this order: ${want.headings.map((h) => `"## ${h}"`).join(", ")}. Found: ${got.headings.map((h) => `"## ${h}"`).join(", ") || "none"}.`,
    );
  }
  if (want.roles.length) {
    const missing = want.roles.filter((r) => !got.roles.includes(r));
    const extra = got.roles.filter((r) => !want.roles.includes(r));
    if (missing.length) violations.push(`Role headers missing or altered (copy them verbatim): ${missing.map((r) => `"### ${r}"`).join("; ")}.`);
    if (extra.length) violations.push(`Role headers not in the master CV (remove or restore the original): ${extra.map((r) => `"### ${r}"`).join("; ")}.`);
    const kept = got.roles.filter((r) => want.roles.includes(r));
    if (!missing.length && kept.join("\n") !== want.roles.filter((r) => kept.includes(r)).join("\n")) {
      violations.push("Roles must stay in the master CV's reverse-chronological order.");
    }
  }
  const numbers = ungroundedNumbers(masterMd, generatedMd);
  if (numbers.length) violations.push(`Numbers that do not appear in the master CV (remove them or use the master's exact figures): ${numbers.join(", ")}.`);
  const unbolded = bulletsWithoutBold(generatedMd);
  if (unbolded.length) violations.push(`Experience / achievement bullets missing their **bold** key metric/outcome: ${unbolded.map((b) => `"${b}"`).join("; ")}.`);
  return { ok: violations.length === 0, violations };
}
