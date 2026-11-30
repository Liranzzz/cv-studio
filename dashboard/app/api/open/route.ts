import { execFile } from "node:child_process";
import { safeFolder } from "@/lib/server/folders";

/** Open a company folder in Finder. */
export async function POST(req: Request) {
  const { folder } = await req.json();
  try {
    execFile("open", [safeFolder(folder)]);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
