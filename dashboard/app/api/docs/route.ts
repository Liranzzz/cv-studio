import { docResult, generateDoc, isDocKind, readDoc, saveDoc } from "@/lib/server/docs";
import { readUserConfig } from "@/lib/server/userConfig";
import { toLang } from "@/lib/languages";

const fail = (e: unknown, status = 400) => Response.json({ error: (e as Error).message }, { status });

/** GET ?folder=&kind=cover|note: the cover letter / outreach note for a company folder (current or legacy file). */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const kind = params.get("kind");
  try {
    if (!isDocKind(kind)) throw new Error("kind must be cover or note");
    const { text, file } = readDoc(params.get("folder") ?? "", kind);
    return Response.json({ ...docResult(kind, text), exists: Boolean(text), file });
  } catch (e) {
    return fail(e);
  }
}

/** POST {folder, kind, cvFile?, lang?}: generate (or regenerate) on demand; lang defaults to Settings' cv_language. */
export async function POST(req: Request) {
  const { folder, kind, cvFile, lang } = await req.json().catch(() => ({}));
  try {
    if (!isDocKind(kind)) throw new Error("kind must be cover or note");
    return Response.json(await generateDoc(String(folder ?? ""), kind, cvFile, toLang(lang, readUserConfig().cv_language)));
  } catch (e) {
    return fail(e, 500);
  }
}

/** PUT {folder, kind, text}: save manual edits. */
export async function PUT(req: Request) {
  const { folder, kind, text } = await req.json().catch(() => ({}));
  try {
    if (!isDocKind(kind)) throw new Error("kind must be cover or note");
    if (typeof text !== "string") throw new Error("text required");
    return Response.json(saveDoc(String(folder ?? ""), kind, text));
  } catch (e) {
    return fail(e);
  }
}
