import { NextResponse, type NextRequest } from "next/server";

/**
 * The API reads and writes personal files, runs local scripts and holds AI keys, so only this dashboard may call it.
 * - Host must be loopback: blocks DNS-rebinding (an attacker domain re-pointed at 127.0.0.1).
 * - Browser requests must be same-origin: blocks other websites from POSTing to http://localhost:3333/api/...
 *   Non-browser clients (curl, scripts) send neither Origin nor Sec-Fetch-Site and are allowed.
 */
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

function hostOf(origin: string) {
  try {
    return new URL(origin).host;
  } catch {
    return "invalid";
  }
}

export function proxy(req: NextRequest) {
  const host = req.headers.get("host") ?? "";
  if (!LOOPBACK.test(host)) return NextResponse.json({ error: "CV Studio only accepts requests to localhost." }, { status: 403 });
  const site = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  const originHost = origin === null ? null : hostOf(origin); // "null" origins (sandboxed frames) count as foreign
  if ((site && site !== "same-origin" && site !== "none") || (originHost !== null && originHost !== host)) return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 });
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
