import fs from "node:fs";
import { CV_FILE_RE, safeFileInFolder } from "@/lib/server/folders";
import { backupOriginalPdf, renderPdf } from "@/lib/server/pdf";

function resolve(folder: unknown, file: unknown) {
  if (typeof file !== "string" || !file) throw new Error("No CV file name was sent");
  if (!CV_FILE_RE.test(file)) throw new Error(`Not a CV file: ${file} (expected a "<Name> CV <Role>.md" file)`);
  return safeFileInFolder(String(folder ?? ""), file);
}

/** Load a CV's Markdown (the cover letter / outreach note are served by /api/docs). */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  try {
    const mdPath = resolve(params.get("folder"), params.get("file"));
    return Response.json({
      markdown: fs.readFileSync(mdPath, "utf8"),
      hasPdf: fs.existsSync(mdPath.replace(/\.md$/, ".pdf")),
    });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

/** Save edited Markdown and re-render the PDF. */
export async function PUT(req: Request) {
  const { folder, file, cvFile, markdown } = await req.json();
  try {
    if (typeof markdown !== "string") throw new Error("markdown required");
    const mdPath = resolve(folder, file ?? cvFile); // accept either key; GET uses ?file=, the UI selection calls it cvFile
    backupOriginalPdf(mdPath);
    fs.writeFileSync(mdPath, markdown);
    const { pages } = await renderPdf(mdPath);
    return Response.json({ ok: true, pages });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
