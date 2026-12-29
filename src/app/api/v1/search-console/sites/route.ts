
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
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

    const accessToken = await getGoogleAccessToken(googleAccountId);

    const oauth2Client = new google.auth.OAuth2();
    oauth2Client.setCredentials({
      access_token: accessToken,
    });

    const searchConsole = google.webmasters({
      version: "v3",
      auth: oauth2Client,
    });

    const response = await searchConsole.sites.list();

    const sites = response.data.siteEntry ?? [];

    for (const site of sites) {
      if (!site.siteUrl) continue;

      await db
        .insert(searchConsoleSites)
        .values({
          userId: account.userId,
          googleAccountId: account.id,
          siteUrl: site.siteUrl,
          permissionLevel: site.permissionLevel ?? null,
        })
        .onConflictDoUpdate({
          target: [
            searchConsoleSites.googleAccountId,
            searchConsoleSites.siteUrl,
          ],
          set: {
            permissionLevel: site.permissionLevel ?? null,
            updatedAt: new Date(),
          },
        });
    }

    return NextResponse.json(
      {
        ok: true,
        data: {
          total: sites.length,
          sites,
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
        message: "Unable to fetch Search Console sites",
      },
      { status: 500 }
    );
  }
}
