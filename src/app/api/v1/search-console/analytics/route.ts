
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { google } from "googleapis";
import { z } from "zod";

import { requireDb } from "@/src/db";
import { googleAccounts } from "@/src/db/schema/google-accounts";
import { searchConsoleSites } from "@/src/db/schema/search-console-sites";

import { verifyAuthSession } from "@/src/lib/security/auth-session";
import { getGoogleAccessToken } from "@/src/lib/google/google-access-token";
import {
  extractBearerToken,
  isValidSiteUrl,
  logRouteError,
  readJsonBody,
} from "@/src/lib/search-console/auth-and-site";

const analyticsSchema = z.object({
  siteUrl: z.string().min(1).max(2048),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dimensions: z
    .array(
      z.enum(["date", "query", "page", "country", "device", "searchAppearance"])
    )
    .max(6)
    .optional(),
  searchType: z
    .enum(["web", "image", "video", "news", "discover", "googleNews"])
    .default("web"),
  rowLimit: z.number().int().min(1).max(25000).default(1000),
  startRow: z.number().int().min(0).default(0),
});

function isValidDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

export async function POST(request: NextRequest) {
  try {
    const sessionToken = extractBearerToken(request);

    if (!sessionToken) {
      return NextResponse.json(
        { ok: false, message: "Authentication required" },
        { status: 401 }
      );
    }

    const googleAccountId = await verifyAuthSession(sessionToken);

    if (!googleAccountId) {
      return NextResponse.json(
        { ok: false, message: "Invalid or expired session" },
        { status: 401 }
      );
    }

    const parsedBody = await readJsonBody(request);
    if (!parsedBody.ok) return parsedBody.response;

    const validation = analyticsSchema.safeParse(parsedBody.data);

    if (!validation.success) {
      return NextResponse.json(
        { ok: false, message: "Invalid analytics request" },
        { status: 400 }
      );
    }

    const {
      siteUrl,
      startDate,
      endDate,
      dimensions,
      searchType,
      rowLimit,
      startRow,
    } = validation.data;

    if (!isValidSiteUrl(siteUrl)) {
      return NextResponse.json(
        { ok: false, message: "Valid siteUrl is required" },
        { status: 400 }
      );
    }

    if (
      !isValidDate(startDate) ||
      !isValidDate(endDate) ||
      startDate > endDate
    ) {
      return NextResponse.json(
        { ok: false, message: "Invalid date range" },
        { status: 400 }
      );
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
      return NextResponse.json(
        { ok: false, message: "Google account not found" },
        { status: 404 }
      );
    }

    const [authorizedSite] = await db
      .select({ id: searchConsoleSites.id })
      .from(searchConsoleSites)
      .where(
        and(
          eq(searchConsoleSites.siteUrl, siteUrl),
          eq(searchConsoleSites.googleAccountId, account.id),
          eq(searchConsoleSites.userId, account.userId)
        )
      )
      .limit(1);

    if (!authorizedSite) {
      return NextResponse.json(
        { ok: false, message: "Site not found or access denied" },
        { status: 403 }
      );
    }

    const accessToken = await getGoogleAccessToken(googleAccountId);

    const oauth2Client = new google.auth.OAuth2();

    oauth2Client.setCredentials({
      access_token: accessToken,
    });

    const searchConsole = google.webmasters({
      version: "v3",
      auth: oauth2Client,
    });

    const response = await searchConsole.searchanalytics.query({
      siteUrl,
      requestBody: {
        startDate,
        endDate,
        dimensions,
        searchType,
        rowLimit,
        startRow,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        data: {
          siteUrl,
          startDate,
          endDate,
          rows: response.data.rows ?? [],
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    logRouteError("search-console:analytics", error);
    return NextResponse.json(
      {
        ok: false,
        message: "Unable to fetch Search Console analytics",
      },
      { status: 500 }
    );
  }
}
