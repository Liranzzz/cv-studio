import path from "node:path";
import { NextResponse } from "next/server";
import { safeFolder } from "@/lib/server/folders";
import {
  addLearning,
  computeNudges,
  debriefDraftFromReview,
  deleteInterview,
  deleteLearning,
  listInterviews,
  listLearnings,
  tickNotifications,
  updateInterview,
  upsertInterview,
} from "@/lib/server/interviewLoop";
import { isInterviewStage } from "@/lib/interviewStages";
import type { LoopResponse } from "@/lib/interviewLoop";

/**
 * Proactive interview loop (timestamps only, zero calendar).
 * GET    [?folder=]                                          -> {interviews, learnings, nudges} (also fires due macOS notifications)
 * POST   {kind:"interview", folder, startTime, endTime?, stage?}  -> manual "+ Log Interview Time"
 * POST   {kind:"learning", folder, interviewId?, stage?, wentWell[], stumbledOn[], communicationTriggers[], nextRoundFocus}
 * POST   {kind:"pull-review", folder}                        -> {draft} mapped from the latest complete Interview Review (no AI)
 * PATCH  {id, stage?, startTime?, endTime?, debriefed?}
 * DELETE {id} (interview) or {learningId}
 */
const err = (e: unknown, status = 400) => NextResponse.json({ error: (e as Error).message }, { status });

function folderName(v: unknown): string {
  return path.basename(safeFolder(v));
}

export async function GET(req: Request) {
  const folder = new URL(req.url).searchParams.get("folder") || undefined;
  try {
    tickNotifications();
    const all = listInterviews();
    const body: LoopResponse = {
      interviews: folder ? all.filter((i) => i.folder === folder) : all,
      learnings: listLearnings(folder),
      nudges: computeNudges(Date.now(), all),
    };
    return NextResponse.json(body);
  } catch (e) {
    return err(e, 500);
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  try {
    const folder = folderName(body.folder);
    if (body.kind === "interview") {
      if (body.stage !== undefined && !isInterviewStage(body.stage)) throw new Error("Invalid stage");
      const res = upsertInterview({ company: String(body.company || folder), folder, stage: body.stage, startTime: body.startTime, endTime: body.endTime, source: "manual" });
      return NextResponse.json(res);
    }
    if (body.kind === "learning") {
      const learning = addLearning({ ...body, folder });
      return NextResponse.json({ learning });
    }
    if (body.kind === "pull-review") {
      const draft = debriefDraftFromReview(folder);
      if (!draft) throw new Error("No complete Interview Review for this company yet");
      return NextResponse.json({ draft });
    }
    throw new Error("Unknown kind");
  } catch (e) {
    return err(e);
  }
}

export async function PATCH(req: Request) {
  const { id, stage, startTime, endTime, debriefed } = await req.json().catch(() => ({}));
  try {
    return NextResponse.json({ interview: updateInterview(String(id), { stage, startTime, endTime, debriefed }) });
  } catch (e) {
    return err(e);
  }
}

export async function DELETE(req: Request) {
  const { id, learningId } = await req.json().catch(() => ({}));
  try {
    if (learningId) deleteLearning(String(learningId));
    else deleteInterview(String(id));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return err(e);
  }
}
