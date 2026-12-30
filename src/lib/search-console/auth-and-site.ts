import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { google } from "googleapis";

import { requireDb } from "@/src/db";
import { googleAccounts } from "@/src/db/schema/google-accounts";
import { searchConsoleSites } from "@/src/db/schema/search-console-sites";
import { verifyAuthSession } from "@/src/lib/security/auth-session";
import { getGoogleAccessToken } from "@/src/lib/google/google-access-token";

export type AuthenticatedAccount = {
  sessionToken: string;
  googleAccountId: string;
  userId: string;
};

export function extractBearerToken(request: NextRequest): string | null {
  const authorization = request.headers.get("authorization");
  if (!authorization) return null;

  const match = authorization.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  return token ? token : null;
}

export async function authenticateAccount(
  request: NextRequest
): Promise<
  | { ok: true; account: AuthenticatedAccount }
  | { ok: false; response: NextResponse }
> {
  const sessionToken = extractBearerToken(request);

  if (!sessionToken) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, message: "Authentication required" },
        { status: 401 }
      ),
    };
  }

  const googleAccountId = await verifyAuthSession(sessionToken);

  if (!googleAccountId) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, message: "Invalid or expired session" },
        { status: 401 }
      ),
    };
  }

  const db = requireDb();

  const [account] = await db
    .select({
      id: googleAccounts.id,
      userId: googleAccounts.userId,
    })
    .from(googleAccounts)
    .where(eq(googleAccounts.id, googleAccountId))
    .limit(1);

  if (!account) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, message: "Google account not found" },
        { status: 404 }
      ),
    };
  }

  return {
    ok: true,
    account: {
      sessionToken,
      googleAccountId: account.id,
      userId: account.userId,
    },
  };
}

export function isValidSiteUrl(siteUrl: string): boolean {
  if (!siteUrl || siteUrl.length > 2048) return false;

  if (/^sc-domain:[a-zA-Z0-9.-]+$/.test(siteUrl)) {
    return true;
  }

  try {
    const url = new URL(siteUrl);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export function getPreviousDateRange(
  startDate: string,
  endDate: string
): { startDate: string; endDate: string; days: number } {
  const startMs = Date.parse(`${startDate}T00:00:00.000Z`);
  const endMs = Date.parse(`${endDate}T00:00:00.000Z`);
  const dayMs = 24 * 60 * 60 * 1000;
  const days = Math.round((endMs - startMs) / dayMs) + 1;

  const prevEndMs = startMs - dayMs;
  const prevStartMs = prevEndMs - (days - 1) * dayMs;

  return {
    startDate: new Date(prevStartMs).toISOString().slice(0, 10),
    endDate: new Date(prevEndMs).toISOString().slice(0, 10),
    days,
  };
}

export async function authorizeSearchConsoleSite(
  account: AuthenticatedAccount,
  siteUrl: string
): Promise<boolean> {
  const db = requireDb();

  const [authorizedSite] = await db
    .select({ id: searchConsoleSites.id })
    .from(searchConsoleSites)
    .where(
      and(
        eq(searchConsoleSites.siteUrl, siteUrl),
        eq(searchConsoleSites.googleAccountId, account.googleAccountId),
        eq(searchConsoleSites.userId, account.userId)
      )
    )
    .limit(1);

  return Boolean(authorizedSite);
}

export async function createWebmastersClient(googleAccountId: string) {
  const accessToken = await getGoogleAccessToken(googleAccountId);
  const oauth2Client = new google.auth.OAuth2();
  oauth2Client.setCredentials({ access_token: accessToken });

  return google.webmasters({
    version: "v3",
    auth: oauth2Client,
  });
}

export function pctChange(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / previous) * 100).toFixed(2));
}

export function roundNum(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function logRouteError(tag: string, error: unknown): void {
  unstable_rethrow(error);
  const name = error instanceof Error ? error.name : "UnknownError";
  const message =
    error instanceof Error
      ? error.message.replace(/[\r\n]+/g, " ").slice(0, 160)
      : "Unknown error";
  console.error(`[${tag}] ${JSON.stringify({ name, message })}`);
}

export function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export async function readJsonBody(
  request: NextRequest
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    const data: unknown = await request.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, message: "Invalid JSON body" },
        { status: 400 }
      ),
    };
  }
}
