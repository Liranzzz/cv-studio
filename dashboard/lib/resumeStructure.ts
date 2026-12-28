import type {Rule} from "./resumeLayout";
export function resumeStructure(md: string) {
  const sections: { title: string; level: number; count: number; bold: number; prose: boolean }[] = [];
  for (const line of md.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const heading = /^(#{2,3})[ \t]+(.+)$/.exec(line);
    if (heading) {
      sections.push({ title: heading[2].trim(), level: heading[1].length, count: 0, bold: 0, prose: false });
      continue;
    }
    const current = sections.at(-1);
    if (!current || !line.trim()) continue;
    if (/^\s*[-*+]\s+\S/.test(line)) {
      current.count++;
      if (/\*\*[^*\s][^*]*\*\*/.test(line)) current.bold++;
    } else if (!current.count) current.prose = true;
  }
  return sections;
}

/** A role (### section) with more source bullets than this is capped to ROLE_BULLET_MIN..ROLE_BULLET_CAP, e.g. a 10-bullet CommBox. */
export const ROLE_BULLET_CAP = 7;
export const ROLE_BULLET_MIN = 6;

/** Allowed bullet range for a section: roles may flex by relevance (1..source, capped); everything else is exact. */
export function bulletRange(level: number, source: number, count: "source" | "flexible" | number): [number, number] | null {
  if (count === "flexible") return null;
  if (count !== "source") return [count, count];
  if (level !== 3 || !source) return [source, source];
  return source > ROLE_BULLET_CAP ? [ROLE_BULLET_MIN, ROLE_BULLET_CAP] : [1, source];
}

export function structureErrors(master: string, draft: string, translated = false, rules:Rule[] = []) {
  const expected = resumeStructure(master);
  const actual = resumeStructure(draft);
  if (expected.length !== actual.length) return ["Keep all headings and subheadings in their original order."];
  return expected.flatMap((s, i) => {
    const a = actual[i];
    if (s.level !== a.level || (!translated && s.title !== a.title)) return ["Restore heading " + s.title];
    const rule=rules[i];
    const count=rule?.count ?? "source";
    const range=bulletRange(s.level,s.count,count);
    if (range && (a.count<range[0] || a.count>range[1])) return [s.title+": expected "+(range[0]===range[1]?range[0]:range[0]+"-"+range[1])+" bullets, found "+a.count];
    if (!range && !a.count && !a.prose && actual[i+1]?.level!==3) return [s.title+": missing content"];
    if (count==="source" && s.prose && !a.prose) return [s.title+": keep the opening paragraph"];
    const bold=rule?.bold ?? "source";
    if ((bold==="required" || (bold==="source" && s.count && s.bold===s.count)) && a.bold!==a.count)
      return [s.title+": keep a bold highlight in each bullet"];
    if (bold==="none" && a.bold) return [s.title+": remove bold highlights"];
    return [];
  });
}
