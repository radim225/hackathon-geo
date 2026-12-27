import { NextRequest, NextResponse } from "next/server";
import {
  authorizeRequest,
  authErrorResponse,
  checkRateLimit,
  getClientIp,
  rateLimitExceededResponse,
  rateLimitForPath,
  rejectOversizedBody,
} from "@/lib/apiProtect";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const ip = getClientIp(request);

  const oversized = rejectOversizedBody(request, pathname);
  if (oversized) return oversized;

  const limited = checkRateLimit(`${pathname}:${ip}`, rateLimitForPath(pathname));
  if (!limited.ok) {
    return rateLimitExceededResponse(limited.retryAfterSec);
  }

  const auth = await authorizeRequest(request);
  if (!auth.ok) {
    return authErrorResponse(auth);
  }

  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};
