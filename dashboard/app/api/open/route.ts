import { execFile } from "node:child_process";
import { safeFileInFolder, safeFolder } from "@/lib/server/folders";

/** Open a company folder in Finder. Body: {folder, file?}; with `file`, reveal (select) that file in its folder instead. */
export async function POST(req: Request) {
  const { folder, file } = await req.json();
  try {
    if (file !== undefined) execFile("open", ["-R", safeFileInFolder(String(folder ?? ""), file)]);
    else execFile("open", [safeFolder(folder)]);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
