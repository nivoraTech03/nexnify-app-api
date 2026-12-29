
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { google } from "googleapis";

import { requireDb } from "@/src/db";
import { googleAccounts } from "@/src/db/schema/google-accounts";
import { searchConsoleSites } from "@/src/db/schema/search-console-sites";

import { verifyAuthSession } from "@/src/lib/security/auth-session";
import { getGoogleAccessToken } from "@/src/lib/google/google-access-token";

export async function GET(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return NextResponse.json(
        { ok: false, message: "Authentication required" },
        { status: 401 }
      );
    }

    const sessionToken = authorization.slice(7).trim();
    const googleAccountId = await verifyAuthSession(sessionToken);

    if (!googleAccountId) {
      return NextResponse.json(
        { ok: false, message: "Invalid or expired session" },
        { status: 401 }
      );
    }

    const siteUrl = request.nextUrl.searchParams.get("siteUrl")?.trim();

    const isDomainProperty =
      !!siteUrl &&
      /^sc-domain:[a-zA-Z0-9.-]+$/.test(siteUrl);

    const isUrlPrefixProperty = (() => {
      if (!siteUrl || siteUrl.length > 2048) return false;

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
    })();

    if (!siteUrl || (!isDomainProperty && !isUrlPrefixProperty)) {
      return NextResponse.json(
        { ok: false, message: "Valid siteUrl is required" },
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
    oauth2Client.setCredentials({ access_token: accessToken });

    const searchConsole = google.webmasters({
      version: "v3",
      auth: oauth2Client,
    });

    const response = await searchConsole.sitemaps.list({ siteUrl });

    return NextResponse.json(
      {
        ok: true,
        data: {
          siteUrl,
          total: response.data.sitemap?.length ?? 0,
          sitemaps: response.data.sitemap ?? [],
        },
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        message: "Unable to fetch Search Console sitemaps",
      },
      { status: 500 }
    );
  }
}
