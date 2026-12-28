import fs from "node:fs";
import path from "node:path";
import { CANDIDATES_PATH, findFolderForCompany, listCompanyFolders, safeFolder } from "./folders";

export const JD_FILE = "job_description.txt";
const JD_FILES = [JD_FILE, "jd.txt"];

export type FolderJob = { company: string; title: string | null; jobText: string; source: "folder" | "candidates" };

/** Save the JD next to the CV so the folder can be regenerated later without candidates.json. */
export function saveJobDescription(dir: string, job: { company: string; title: string; url?: string; jobText: string }) {
  const header = [`Company: ${job.company}`, job.title ? `Role: ${job.title}` : "", job.url && /^https?:/.test(job.url) ? `URL: ${job.url}` : ""].filter(Boolean).join("\n");
  fs.writeFileSync(path.join(dir, JD_FILE), `${header}\n---\n${job.jobText.trim()}\n`);
}

/**
 * The job description for a company folder: job_description.txt / jd.txt inside the folder first,
 * then the matching job in candidates.json. null when neither exists (older folders).
 */
export function findJobForFolder(folder: string): FolderJob | null {
  const dir = safeFolder(folder);
  const fallbackCompany = folder.replace(/_/g, " ");

  for (const name of JD_FILES) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    // Files written by saveJobDescription() start with "Company: / Role: / URL:" lines and a "---" separator.
    const [head, body] = text.includes("\n---\n") ? text.split(/\n---\n([\s\S]*)/) : ["", text];
    if (!body?.trim()) continue;
    return {
      company: head.match(/^Company:\s*(.+)$/m)?.[1]?.trim() || fallbackCompany,
      title: head.match(/^Role:\s*(.+)$/m)?.[1]?.trim() || null,
      jobText: body.trim(),
      source: "folder",
    };
  }

  try {
    const folders = listCompanyFolders();
    const candidates: { company?: string; title?: string; raw_text?: string }[] = JSON.parse(fs.readFileSync(CANDIDATES_PATH, "utf8")).candidates ?? [];
    const hit = candidates.find((c) => c.company && c.raw_text && findFolderForCompany(c.company, folders)?.name === folder);
    if (hit) {
      return { company: hit.company!.trim(), title: hit.title?.replace(/\s+[@|].*$/, "").trim() || null, jobText: hit.raw_text!, source: "candidates" };
    }
  } catch {
    /* no candidates.json */
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// URL scraper for "Import from Link 🔗" (Add Job). Order: ATS JSON APIs (Greenhouse, Lever, Ashby, Workable) ->
// LinkedIn guest job card -> schema.org JobPosting JSON-LD -> OpenGraph + readable main-content text.
// ---------------------------------------------------------------------------------------------------------------

export type ScrapedJob = {
  url: string;
  company: string;
  title: string;
  description: string;
  source: "greenhouse-api" | "lever-api" | "ashby-api" | "workable-api" | "comeet-api" | "linkedin" | "json-ld" | "page";
  complete: boolean; // false: login wall / too little text, so the user should paste the JD
};

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7",
  "Accept-Language": "en-US,en;q=0.9,he;q=0.8",
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: "...", bull: "•" };
export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m),
  );

/** Readable text from an HTML fragment: block elements become line breaks, list items "- " bullets. */
export const JD_MAX_CHARS = 20000;

export function htmlToText(html: string, limit = JD_MAX_CHARS): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<(br|hr)\s*\/?>/gi, "\n")
      .replace(/<\/?(p|div|section|article|h[1-6]|ul|ol|tr|table|header|footer|main)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .replace(/\n- \n/g, "\n")
    .slice(0, limit);
}

const titleCase = (slug: string) => slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const cleanTitle = (t: string) => decodeEntities(t).replace(/\s+[@|].*$/, "").replace(/\s+-\s+(Lever|Greenhouse|Ashby|Workable|Comeet)$/i, "").trim();

/** http(s) only, and never this computer or the local network (the dashboard must not fetch itself). */
export function assertPublicUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("That doesn't look like a URL.");
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Only http(s) links can be imported.");
  if (/^(localhost|0\.0\.0\.0|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i.test(u.hostname) || u.hostname.endsWith(".local")) {
    throw new Error("Local and private network addresses can't be imported.");
  }
  return u;
}

/** fetch() with the network cause in the message ("fetch failed" alone says nothing). */
async function fetchWithCause(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    throw new Error(`Couldn't reach ${new URL(url).hostname}${cause ? ` (${cause.code ?? cause.message})` : ""}.`);
  }
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetchWithCause(url, { headers: { ...BROWSER_HEADERS, Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

async function getHtml(url: string): Promise<{ html: string; finalUrl: string }> {
  const r = await fetchWithCause(url, { headers: BROWSER_HEADERS, redirect: "follow", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`The page answered HTTP ${r.status}.`);
  return { html: await r.text(), finalUrl: r.url || url };
}

function done(job: Omit<ScrapedJob, "complete">): ScrapedJob {
  const loginWall = /sign in|log in|join now|authwall/i.test(job.title) || job.description.length < 300;
  return { ...job, company: job.company.trim(), title: cleanTitle(job.title), description: job.description.trim(), complete: !loginWall && Boolean(job.title) };
}

/** Company ATS boards expose public JSON APIs: complete descriptions even when the page itself is rendered by JS. */
async function fromAtsApi(u: URL): Promise<ScrapedJob | null> {
  const href = u.href;
  let m = href.match(/(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/([^/?#]+)\/jobs\/(\d+)/i) ?? null;
  const ghEmbed = u.hostname.includes("greenhouse.io") && u.searchParams.get("for") && (u.searchParams.get("token") || u.searchParams.get("gh_jid"));
  if (m || ghEmbed) {
    const slug = m ? m[1] : u.searchParams.get("for")!;
    const id = m ? m[2] : (u.searchParams.get("token") ?? u.searchParams.get("gh_jid"))!;
    const job = await getJson<{ title: string; content: string; location?: { name?: string } }>(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${id}`);
    const board = await getJson<{ name?: string }>(`https://boards-api.greenhouse.io/v1/boards/${slug}`).catch(() => ({ name: undefined }));
    return done({ url: href, company: board.name || titleCase(slug), title: job.title, description: htmlToText(decodeEntities(job.content)), source: "greenhouse-api" });
  }
  if ((m = href.match(/jobs\.(?:eu\.)?lever\.co\/([^/?#]+)\/([0-9a-f-]{36})/i))) {
    const p = await getJson<{ text: string; descriptionPlain?: string; description?: string; lists?: { text: string; content: string }[]; additionalPlain?: string }>(
      `https://api.lever.co/v0/postings/${m[1]}/${m[2]}`,
    );
    const lists = (p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n\n");
    const description = [p.descriptionPlain ?? htmlToText(p.description ?? ""), lists, p.additionalPlain ?? ""].filter(Boolean).join("\n\n");
    return done({ url: href, company: titleCase(m[1]), title: p.text, description, source: "lever-api" });
  }
  if ((m = href.match(/jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f-]{36})/i))) {
    const board = await getJson<{ jobs: { id: string; title: string; descriptionHtml?: string; descriptionPlain?: string }[] }>(`https://api.ashbyhq.com/posting-api/job-board/${m[1]}`);
    const job = board.jobs.find((j) => j.id === m![2]);
    if (!job) return null;
    return done({ url: href, company: titleCase(decodeURIComponent(m[1])), title: job.title, description: job.descriptionPlain ?? htmlToText(job.descriptionHtml ?? ""), source: "ashby-api" });
  }
  if ((m = href.match(/apply\.workable\.com\/([^/?#]+)\/j\/([A-Z0-9]+)/i))) {
    const j = await getJson<{ title: string; description?: string; requirements?: string; benefits?: string }>(`https://apply.workable.com/api/v2/accounts/${m[1]}/jobs/${m[2]}`);
    const description = [j.description, j.requirements && `Requirements\n${j.requirements}`, j.benefits && `Benefits\n${j.benefits}`].filter(Boolean).map((x) => htmlToText(x!)).join("\n\n");
    return done({ url: href, company: titleCase(m[1]), title: j.title, description, source: "workable-api" });
  }
  return null;
}

/** Comeet pages are JS-rendered: read COMPANY_DATA (uid + public token) from the page, then Comeet's careers API. */
async function fromComeet(u: URL): Promise<ScrapedJob | null> {
  const m = u.href.match(/comeet\.(?:com|co)\/jobs\/([^/]+)\/([0-9A-F]{2}\.[0-9A-F]{3})\/[^/]*\/([0-9A-F]{2}\.[0-9A-F]{3})/i);
  if (!m) return null;
  const { html } = await getHtml(u.href);
  const embedded = (name: string) => {
    const hit = html.match(new RegExp(`${name}\\s*=\\s*(\\{[\\s\\S]*?\\});\\s*\\n`));
    try {
      return hit ? (JSON.parse(hit[1]) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const company = embedded("COMPANY_DATA") as { name?: string; token?: string; company_uid?: string } | null;
  const position = embedded("POSITION_DATA") as { name?: string } | null;
  const uid = company?.company_uid ?? m[2];
  let description = "";
  let title = position?.name ?? "";
  if (company?.token) {
    const api = await getJson<{ name?: string; details?: { name: string; value: string }[] }>(
      `https://www.comeet.co/careers-api/2.0/company/${uid}/positions/${m[3]}?token=${company.token}&details=true`,
    ).catch(() => null);
    if (api) {
      title = api.name ?? title;
      description = (api.details ?? []).map((d) => `${d.name}\n${htmlToText(d.value ?? "")}`).join("\n\n");
    }
  }
  return done({ url: u.href, company: company?.name ?? titleCase(m[1]), title, description, source: "comeet-api" });
}

/** LinkedIn job pages need a login; the public "guest" job card has the same title, company and description. */
async function fromLinkedIn(u: URL): Promise<ScrapedJob | null> {
  const id = u.href.match(/linkedin\.com\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})/i)?.[1] ?? (u.hostname.includes("linkedin.com") ? u.searchParams.get("currentJobId") : null);
  if (!id) return null;
  const guest = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`;
  const { html } = await getHtml(guest).catch(async () => {
    await new Promise((r) => setTimeout(r, 2000)); // rate-limited: one retry
    return getHtml(guest);
  });
  const pick = (re: RegExp) => htmlToText(html.match(re)?.[1] ?? "").replace(/\n/g, " ").trim();
  const title = pick(/<h2[^>]*top-card-layout__title[^>]*>([\s\S]*?)<\/h2>/i) || pick(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const company = pick(/<a[^>]*topcard__org-name-link[^>]*>([\s\S]*?)<\/a>/i) || pick(/<span[^>]*topcard__flavor[^>]*>([\s\S]*?)<\/span>/i);
  const description = htmlToText(html.match(/<div[^>]*show-more-less-html__markup[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "");
  return done({ url: `https://www.linkedin.com/jobs/view/${id}/`, company, title, description, source: "linkedin" });
}

type LdNode = { "@type"?: string | string[]; "@graph"?: LdNode[]; title?: string; description?: string; hiringOrganization?: { name?: string } | string };

function findJobPosting(html: string): LdNode | null {
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const queue: unknown[] = Array.isArray(data) ? [...data] : [data];
    while (queue.length) {
      const node = queue.shift() as LdNode | null;
      if (!node || typeof node !== "object") continue;
      const type = node["@type"];
      if (type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"))) return node;
      if (Array.isArray(node["@graph"])) queue.push(...node["@graph"]);
    }
  }
  return null;
}

const meta = (html: string, prop: string) =>
  decodeEntities(
    html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i"))?.[1] ??
      html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i"))?.[1] ??
      "",
  ).trim();

/** "Senior PM - Wiliot | Built In" / "Product Manager at Pcentra — Tel Aviv" / "Acme hiring Senior PM" -> {title, company}. */
export function splitTitle(raw: string): { title: string; company: string } {
  const t = decodeEntities(raw).replace(/\s*[|·]\s*(Built In|LinkedIn|Glassdoor|Indeed|Comeet|Lever|Greenhouse|Workable|Ashby|Wellfound)[^|]*$/i, "").trim();
  let m = t.match(/^(.+?)\s+at\s+(.+?)(?:\s+[—–-]\s+.*)?$/i);
  if (m) return { title: m[1].trim(), company: m[2].trim() };
  if ((m = t.match(/^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+.*)?$/i))) return { title: m[2].trim(), company: m[1].trim() };
  if ((m = t.match(/^(.+?)\s+[-–—|]\s+(.+)$/))) return { title: m[1].trim(), company: m[2].trim() };
  return { title: t, company: "" };
}

/** Page chrome that is never part of a job description. */
const stripChrome = (html: string) => html.replace(/<(nav|header|footer|aside|form|script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");

/** Inner HTML of the first element whose open tag matches `open` (same tag name, nesting respected). */
function elementHtml(html: string, open: RegExp): string | null {
  const m = open.exec(html);
  if (!m) return null;
  const tag = /^<([a-z0-9]+)/i.exec(m[0])![1];
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = m.index + m[0].length;
  let depth = 1;
  for (let t = re.exec(html); t; t = re.exec(html)) {
    depth += t[1] ? -1 : t[0].endsWith("/>") ? 0 : 1;
    if (!depth) return html.slice(m.index + m[0].length, t.index);
  }
  return html.slice(m.index + m[0].length);
}

/**
 * The whole posting body from the DOM: the most specific content container that holds a real description
 * (.job-description, [role=main], <main>, #content, <article>), else <body>, with nav/header/footer/scripts removed.
 */
export function mainText(html: string): string {
  const clean = stripChrome(html);
  const containers = [
    /<[a-z0-9]+\b[^>]*(?:class|id)=["'][^"']*(?:job[-_ ]?description|jobdescription|job[-_ ]?details|posting[-_ ]?(?:body|content|description))[^"']*["'][^>]*>/i,
    /<[a-z0-9]+\b[^>]*role=["']main["'][^>]*>/i,
    /<main\b[^>]*>/i,
    /<[a-z0-9]+\b[^>]*id=["']content["'][^>]*>/i,
    /<article\b[^>]*>/i,
  ];
  let best = "";
  for (const re of containers) {
    const inner = elementHtml(clean, re);
    const text = inner ? htmlToText(inner) : "";
    if (text.length > best.length) best = text;
    if (text.length >= 1500) return text; // a full description: stop at the most specific container
  }
  const body = htmlToText(elementHtml(clean, /<body\b[^>]*>/i) ?? clean);
  return body.length > best.length * 1.5 ? body : best || body;
}

/** JSON-LD is often a teaser: use the longer text, keeping the JSON-LD part when the DOM text doesn't contain it. */
function mergeDescriptions(ld: string, page: string): string {
  if (page.length <= ld.length * 1.2) return ld;
  const probe = ld.slice(0, 80).toLowerCase();
  return (page.toLowerCase().includes(probe) ? page : `${ld}\n\n${page}`).slice(0, JD_MAX_CHARS);
}

/** Fetch a job posting URL and extract {company, title, description}. Throws only when the page can't be fetched at all. */
export async function scrapeJobUrl(raw: string): Promise<ScrapedJob> {
  const u = assertPublicUrl(raw);
  try {
    const ats = await fromAtsApi(u);
    if (ats?.complete) return ats;
  } catch {
    /* fall through to the page itself */
  }
  const linkedIn = await fromLinkedIn(u).catch(() => null);
  if (linkedIn) return linkedIn;
  const comeet = await fromComeet(u).catch(() => null);
  if (comeet?.complete) return comeet;

  const { html, finalUrl } = await getHtml(u.href);
  const ld = findJobPosting(html);
  const siteName = meta(html, "og:site_name");
  const pageText = mainText(html);
  const ldText = ld?.description ? htmlToText(decodeEntities(ld.description)) : "";
  if (ld?.title && ldText) {
    const org = typeof ld.hiringOrganization === "string" ? ld.hiringOrganization : ld.hiringOrganization?.name;
    return done({ url: finalUrl, company: org || siteName, title: ld.title, description: mergeDescriptions(ldText, pageText), source: "json-ld" });
  }
  const pageTitle = htmlToText(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\n/g, " ");
  const split = splitTitle(meta(html, "og:title") || pageTitle);
  const h1 = htmlToText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "").replace(/\n/g, " ");
  const title = split.company ? split.title : h1 || split.title;
  const aggregator = /built ?in|linkedin|glassdoor|indeed|secret ?tel ?aviv/i.test(siteName);
  return done({ url: finalUrl, company: split.company || (aggregator ? "" : siteName), title, description: pageText, source: "page" });
}
