import { listCompanyFolders } from "@/lib/server/folders";

export async function GET() {
  return Response.json(listCompanyFolders());
}
