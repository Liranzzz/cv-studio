import { AUDIO_EXT, MAX_UPLOAD_MB } from "@/lib/interviewReview";
import { safeFolder } from "@/lib/server/folders";
import { assignRecording, keepRecording, relToHome } from "@/lib/server/recordings";

/**
 * Keeps original interview audio permanently in <CV_HOME>/<folder>/recordings/ (never deleted, git-ignored).
 *   POST multipart {folder, file}  -> a manual upload that's transcribed in the browser: saved before transcription.
 *   POST JSON {folder, name}        -> a desktop-recorder import that waited in <CV_HOME>/recordings/ (no job matched)
 *                                      and was then attached to a job: moved into that job's recordings/.
 * -> {ok, recording} (path relative to CV_HOME).
 */
export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    if ((req.headers.get("content-type") ?? "").includes("application/json")) {
      const { folder, name } = (await req.json()) as { folder?: unknown; name?: unknown };
      safeFolder(folder);
      return Response.json({ ok: true, recording: relToHome(assignRecording(name, folder as string)) });
    }
    const form = await req.formData().catch(() => null);
    if (!form) return Response.json({ ok: false, error: `Couldn't read the upload. Files over ${MAX_UPLOAD_MB} MB are not supported.` }, { status: 413 });
    const folder = String(form.get("folder") ?? "");
    const file = form.get("file");
    safeFolder(folder);
    if (!(file instanceof File) || !file.size) return Response.json({ ok: false, error: "No audio file received." }, { status: 400 });
    if (!AUDIO_EXT.test(file.name)) return Response.json({ ok: false, error: "Unsupported file type. Use .m4a, .mp3, .wav or .webm." }, { status: 415 });
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return Response.json({ ok: false, error: `This file is larger than ${MAX_UPLOAD_MB} MB.` }, { status: 413 });
    return Response.json({ ok: true, recording: relToHome(await keepRecording(file, folder)) });
  } catch (e) {
    return Response.json({ ok: false, error: `Couldn't save the recording: ${(e as Error).message}` }, { status: 500 });
  }
}
