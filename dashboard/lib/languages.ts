/**
 * Output languages for generated documents. Two independent defaults live in user_config.json:
 * `cv_language` (tailored CV, cover letter, outreach note) and `prep_language` (Interview Prep brief).
 * CV Studio can override either one per job. Client-safe (no Node imports).
 */
export const LANGUAGES = [
  { code: "en", label: "English", name: "English", flag: "🇺🇸" },
  { code: "he", label: "עברית (Hebrew)", name: "Hebrew", flag: "🇮🇱" },
  { code: "de", label: "Deutsch (German)", name: "German", flag: "🇩🇪" },
  { code: "fr", label: "Français (French)", name: "French", flag: "🇫🇷" },
  { code: "es", label: "Español (Spanish)", name: "Spanish", flag: "🇪🇸" },
  { code: "nl", label: "Nederlands (Dutch)", name: "Dutch", flag: "🇳🇱" },
  { code: "pt", label: "Português (Portuguese)", name: "Portuguese", flag: "🇵🇹" },
] as const;

export type Lang = (typeof LANGUAGES)[number]["code"];

export const DEFAULT_LANG: Lang = "en";

export const isLang = (v: unknown): v is Lang => LANGUAGES.some((l) => l.code === v);

/** A valid language code, or the fallback (request bodies and config values are untrusted). */
export const toLang = (v: unknown, fallback: Lang = DEFAULT_LANG): Lang => (isLang(v) ? v : fallback);

/** English name, used inside AI prompts ("Hebrew"). */
export const langName = (l: Lang) => LANGUAGES.find((x) => x.code === l)!.name;

export const isRtl = (l: Lang) => l === "he";

export const langFlag = (l: Lang) => LANGUAGES.find((x) => x.code === l)!.flag;

/**
 * The language rule every generator adds when the output is not English: natural target-language prose, standard
 * English tech/product terms kept as they are, and facts untouched (grounding rules still apply in full).
 */
export function languageRule(l: Lang): string {
  if (l === "en") return "";
  const name = langName(l);
  return `OUTPUT LANGUAGE: ${name}.
- Write all narrative text in natural, fluent, professional ${name}, the way a native-speaking recruiter or hiring manager writes, never a word-for-word translation.
- Keep standard English tech and product terms and acronyms exactly as they are, in Latin letters: AI, RAG, LLM, SaaS, API, B2B, B2C, PLG, OKRs, KPIs, UX, plus every company, product, tool and technology name.
- Translate wording, never facts: every number, metric, company, product, date and qualifier ("helped", "estimated", "one customer") stays exactly as in the source material. All grounding rules above apply unchanged.${
    l === "he" ? "\n- Hebrew is right-to-left; write numbers and English terms normally inside the Hebrew text (the layout handles direction)." : ""
  }`;
}
