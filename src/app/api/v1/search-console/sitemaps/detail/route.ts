import { NextRequest, NextResponse } from "next/server";

import {
  authenticateAccount,
  authorizeSearchConsoleSite,
  createWebmastersClient,
  isValidSiteUrl,
  jsonNoStore,
  logRouteError,
} from "@/src/lib/search-console/auth-and-site";

function isValidHttpUrl(value: string): boolean {
  if (!value || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const siteUrl = request.nextUrl.searchParams.get("siteUrl")?.trim() ?? "";
    const feedpath = request.nextUrl.searchParams.get("feedpath")?.trim() ?? "";

    if (!isValidSiteUrl(siteUrl)) {
      return NextResponse.json(
        { ok: false, message: "Valid siteUrl is required" },
        { status: 400 }
      );
    }

    if (!isValidHttpUrl(feedpath)) {
      return NextResponse.json(
        { ok: false, message: "Valid sitemap feedpath URL is required" },
        { status: 400 }
      );
    }

    const authorized = await authorizeSearchConsoleSite(auth.account, siteUrl);
    if (!authorized) {
      return NextResponse.json(
        { ok: false, message: "Site not found or access denied" },
        { status: 403 }
      );
    }

    const searchConsole = await createWebmastersClient(
      auth.account.googleAccountId
    );

    const response = await searchConsole.sitemaps.get({
      siteUrl,
      feedpath,
    });

    return jsonNoStore({
      ok: true,
      data: {
        siteUrl,
        feedpath,
        sitemap: response.data,
      },
    });
  } catch (error) {
    logRouteError("search-console:sitemaps-detail", error);
    return NextResponse.json(
      { ok: false, message: "Unable to fetch sitemap details" },
      { status: 500 }
    );
  }
}
