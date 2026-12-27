import { NextResponse } from "next/server";

const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT = 10;

export const MAX_STORED_TRIPS = 500;
export const SAVE_TRIP_MAX_BODY_BYTES = 8 * 1024;

const TRIP_FIELD_LIMITS = {
  userId: 64,
  userDepartment: 64,
  userFuelType: 64,
  userMarketSegment: 64,
  carBrand: 64,
  carModel: 64,
  carFuelType: 64,
  carEfficiency: 32,
  distance: 32,
  duration: 32,
  co2Emissions: 32,
  transportType: 64,
  cost: 32,
  startLocation: 200,
  destination: 200,
  scheduledDateTime: 40,
  tripTimestamp: 40,
} as const;

const TRIP_ALLOWED_KEYS = Object.keys(TRIP_FIELD_LIMITS) as Array<keyof typeof TRIP_FIELD_LIMITS>;
const TRIP_REQUIRED_KEYS = [
  "userId",
  "startLocation",
  "destination",
  "distance",
  "duration",
  "transportType",
] as const;

export type TripPayload = {
  userId: string;
  userDepartment: string;
  userFuelType: string;
  userMarketSegment: string;
  carBrand: string;
  carModel: string;
  carFuelType: string;
  carEfficiency: string;
  distance: string;
  duration: string;
  co2Emissions: string;
  transportType: string;
  cost: string;
  startLocation: string;
  destination: string;
  scheduledDateTime: string;
  tripTimestamp: string;
};

export type ValidateTripResult =
  | { ok: true; trip: TripPayload }
  | { ok: false; error: string };

type RateBucket = { count: number; resetAt: number };

const rateBuckets = new Map<string, RateBucket>();

export function isPublicApiPath(_pathname: string): boolean {
  return false;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export function checkRateLimit(
  key: string,
  limit: number = DEFAULT_RATE_LIMIT,
  windowMs: number = RATE_LIMIT_WINDOW_MS
): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = Date.now();
  const existing = rateBuckets.get(key);

  if (!existing || now >= existing.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }

  if (existing.count >= limit) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
  }

  existing.count += 1;
  return { ok: true };
}

function timingSafeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let mismatch = a.length === b.length ? 0 : 1;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    mismatch |= ca ^ cb;
  }
  return mismatch === 0;
}

function getBearerToken(req: Request): string {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || "";
}

async function verifyFirebaseIdToken(idToken: string): Promise<boolean> {
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!projectId || !idToken) return false;

  try {
    const url = new URL("https://oauth2.googleapis.com/tokeninfo");
    url.searchParams.set("id_token", idToken);
    const res = await fetch(url.toString(), { method: "GET", cache: "no-store" });
    if (!res.ok) return false;

    const payload = (await res.json()) as {
      aud?: string;
      iss?: string;
      exp?: string;
    };

    if (payload.aud !== projectId) return false;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return false;

    const exp = Number(payload.exp);
    if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) return false;

    return true;
  } catch {
    return false;
  }
}

export type AuthResult =
  | { ok: true }
  | { ok: false; status: number; error: string };

export async function authorizeRequest(req: Request): Promise<AuthResult> {
  const sharedSecret = process.env.API_ROUTE_SECRET;
  const firebaseProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;

  if (!sharedSecret && !firebaseProjectId) {
    return {
      ok: false,
      status: 503,
      error: "API authentication is not configured",
    };
  }

  const headerSecret = req.headers.get("x-api-secret")?.trim() || "";
  const bearer = getBearerToken(req);

  if (sharedSecret) {
    if (headerSecret && timingSafeEqual(headerSecret, sharedSecret)) {
      return { ok: true };
    }
    if (bearer && timingSafeEqual(bearer, sharedSecret)) {
      return { ok: true };
    }
  }

  if (firebaseProjectId && bearer.split(".").length === 3) {
    if (await verifyFirebaseIdToken(bearer)) {
      return { ok: true };
    }
  }

  return { ok: false, status: 401, error: "Unauthorized" };
}

export function authErrorResponse(auth: Extract<AuthResult, { ok: false }>): NextResponse {
  return NextResponse.json(
    { error: auth.error },
    { status: auth.status, headers: { "Cache-Control": "no-store" } }
  );
}

export function rateLimitExceededResponse(retryAfterSec: number): NextResponse {
  return NextResponse.json(
    { error: "Too many requests" },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSec),
        "Cache-Control": "no-store",
      },
    }
  );
}

export function rateLimitForPath(pathname: string): number {
  if (pathname.includes("/transcribe")) return 5;
  if (pathname.includes("/replicate")) return 5;
  if (pathname.includes("/deepgram")) return 10;
  return DEFAULT_RATE_LIMIT;
}

export function maxBodyBytesForPath(pathname: string): number {
  if (pathname.includes("/transcribe")) return 12 * 1024 * 1024;
  if (pathname.includes("/replicate")) return 32 * 1024;
  if (pathname.includes("/deepgram")) return 4 * 1024;
  if (pathname === "/api/save-trip") return SAVE_TRIP_MAX_BODY_BYTES;
  return 100 * 1024;
}

function hasDisallowedControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/**
 * Accept only the known trip fields, with string types and bounded lengths.
 * Extra keys, nested objects, and oversized values are rejected.
 */
export function validateTripPayload(input: unknown): ValidateTripResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Trip payload must be a JSON object" };
  }

  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!TRIP_ALLOWED_KEYS.includes(key as keyof typeof TRIP_FIELD_LIMITS)) {
      return { ok: false, error: `Unexpected field: ${key}` };
    }
  }

  const trip = {} as TripPayload;

  for (const key of TRIP_ALLOWED_KEYS) {
    const value = record[key];
    if (value === undefined) {
      trip[key] = "";
      continue;
    }
    if (typeof value !== "string") {
      return { ok: false, error: `${key} must be a string` };
    }
    const limit = TRIP_FIELD_LIMITS[key];
    if (value.length > limit) {
      return { ok: false, error: `${key} exceeds ${limit} characters` };
    }
    if (hasDisallowedControlChars(value)) {
      return { ok: false, error: `${key} contains invalid characters` };
    }
    trip[key] = value;
  }

  for (const key of TRIP_REQUIRED_KEYS) {
    if (!trip[key].trim()) {
      return { ok: false, error: `${key} is required` };
    }
  }

  return { ok: true, trip };
}

export function rejectOversizedBody(req: Request, pathname: string): NextResponse | null {
  const maxBytes = maxBodyBytesForPath(pathname);
  const contentLength = req.headers.get("content-length");
  if (!contentLength) return null;
  const size = Number(contentLength);
  if (!Number.isFinite(size) || size <= maxBytes) return null;
  return NextResponse.json({ error: "Request body too large" }, { status: 413 });
}

const MAX_CHAT_MESSAGES = 32;
const MAX_MESSAGE_CHARS = 8000;

export type SanitizedChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type SanitizeChatResult =
  | { ok: true; messages: SanitizedChatMessage[] }
  | { ok: false; error: string };

/**
 * Limit and sanitize client-supplied chat payloads.
 * Drops system/tool/developer (and any other) roles so clients cannot
 * inject a system prompt or tool transcript through the API.
 */
export function sanitizeChatMessages(input: unknown): SanitizeChatResult {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_CHAT_MESSAGES) {
    return {
      ok: false,
      error: `messages must be a non-empty array of at most ${MAX_CHAT_MESSAGES} items`,
    };
  }

  const messages: SanitizedChatMessage[] = [];

  for (const item of input) {
    if (!item || typeof item !== "object") {
      return { ok: false, error: "each message must be an object" };
    }

    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;

    if (role !== "user" && role !== "assistant") {
      continue;
    }

    if (typeof content !== "string") {
      return { ok: false, error: "message content must be a string" };
    }
    if (content.length > MAX_MESSAGE_CHARS) {
      return { ok: false, error: `message content exceeds ${MAX_MESSAGE_CHARS} characters` };
    }
    if (!content.trim()) {
      continue;
    }

    messages.push({ role, content });
  }

  if (messages.length === 0) {
    return {
      ok: false,
      error: "messages must include at least one user or assistant message",
    };
  }

  return { ok: true, messages };
}

export function validateChatMessages(messages: unknown): string | null {
  const result = sanitizeChatMessages(messages);
  return result.ok ? null : result.error;
}
