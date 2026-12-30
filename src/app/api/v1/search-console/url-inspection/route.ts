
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

const inspectionSchema = z.object({
  siteUrl: z.string().min(1).max(2048),
  inspectionUrl: z.string().url().max(2048),
  languageCode: z.string().min(2).max(20).default("en-US"),
});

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

    const validation = inspectionSchema.safeParse(parsedBody.data);

    if (!validation.success) {
      return NextResponse.json(
        { ok: false, message: "Invalid inspection request" },
        { status: 400 }
      );
    }

    const { siteUrl, inspectionUrl, languageCode } = validation.data;

    if (!isValidSiteUrl(siteUrl)) {
      return NextResponse.json(
        { ok: false, message: "Valid siteUrl is required" },
        { status: 400 }
      );
    }

    const parsedUrl = new URL(inspectionUrl);

    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
      return NextResponse.json(
        { ok: false, message: "Only HTTP and HTTPS URLs are supported" },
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

    const searchConsole = google.searchconsole({
      version: "v1",
      auth: oauth2Client,
    });

    const response = await searchConsole.urlInspection.index.inspect({
      requestBody: {
        inspectionUrl,
        siteUrl,
        languageCode,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        data: response.data,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    logRouteError("search-console:url-inspection", error);
    return NextResponse.json(
      {
        ok: false,
        message: "Unable to inspect URL",
      },
      { status: 500 }
    );
  }
}
