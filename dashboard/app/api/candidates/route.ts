import { loadCandidates } from "@/lib/server/jobs";

export async function GET() {
  return Response.json(loadCandidates());
}
