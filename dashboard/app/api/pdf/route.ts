import fs from "node:fs";
import { CV_FILE_RE, safeFileInFolder } from "@/lib/server/folders";

/** Serve the PDF with the same name as a CV .md file (current or older naming), for the in-app viewer; ?download=1 saves it. */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const file = params.get("file") ?? "";
  try {
    if (!CV_FILE_RE.test(file)) throw new Error("Invalid CV file");
    const pdfName = file.replace(/\.md$/, ".pdf");
    const pdfPath = safeFileInFolder(params.get("folder") ?? "", pdfName);
    const headers: Record<string, string> = { "Content-Type": "application/pdf", "Cache-Control": "no-store" };
    // Keep spaces in the saved name ("Jane Doe CV Senior AI Product Manager.pdf"); filename* covers non-ASCII names.
    if (params.get("download")) {
      headers["Content-Disposition"] = `attachment; filename="${pdfName.replace(/[^\w. ()-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(pdfName)}`;
    }
    return new Response(fs.readFileSync(pdfPath), { headers });
  } catch (e) {
    return new Response((e as Error).message, { status: 404 });
  }
}
