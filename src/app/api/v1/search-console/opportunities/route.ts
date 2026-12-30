import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  authenticateAccount,
  authorizeSearchConsoleSite,
  createWebmastersClient,
  isValidDateString,
  isValidSiteUrl,
  jsonNoStore,
  logRouteError,
  readJsonBody,
  roundNum,
} from "@/src/lib/search-console/auth-and-site";

const opportunitiesSchema = z.object({
  siteUrl: z.string().min(1).max(2048),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  searchType: z
    .enum(["web", "image", "video", "news", "discover", "googleNews"])
    .default("web"),
  minImpressions: z.number().int().min(1).max(1000000).default(20),
  maxCtr: z.number().min(0).max(1).default(0.05),
  minPosition: z.number().min(1).max(100).default(4),
  maxPosition: z.number().min(1).max(100).default(20),
  limit: z.number().int().min(1).max(100).default(25),
});

function estimateTargetCtr(position: number): number {
  if (position <= 3) return 0.12;
  if (position <= 5) return 0.08;
  if (position <= 10) return 0.05;
  return 0.025;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const json = await readJsonBody(request);
    if (!json.ok) return json.response;

    const validation = opportunitiesSchema.safeParse(json.data);
    if (!validation.success) {
      return NextResponse.json(
        { ok: false, message: "Invalid opportunities request" },
        { status: 400 }
      );
    }

    const {
      siteUrl,
      startDate,
      endDate,
      searchType,
      minImpressions,
      maxCtr,
      minPosition,
      maxPosition,
      limit,
    } = validation.data;

    if (!isValidSiteUrl(siteUrl)) {
      return NextResponse.json(
        { ok: false, message: "Valid siteUrl is required" },
        { status: 400 }
      );
    }

    if (
      !isValidDateString(startDate) ||
      !isValidDateString(endDate) ||
      startDate > endDate ||
      minPosition > maxPosition
    ) {
      return NextResponse.json(
        { ok: false, message: "Invalid date or position range" },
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

    const response = await searchConsole.searchanalytics.query({
      siteUrl,
      requestBody: {
        startDate,
        endDate,
        dimensions: ["query", "page"],
        searchType,
        rowLimit: 2500,
      },
    });

    const matches = (response.data.rows ?? [])
      .map((row) => {
        const query = row.keys?.[0] ?? "";
        const page = row.keys?.[1] ?? "";
        const clicks = row.clicks ?? 0;
        const impressions = row.impressions ?? 0;
        const ctr = row.ctr ?? 0;
        const position = row.position ?? 0;
        const targetCtr = estimateTargetCtr(position);
        const estimatedExtraClicks = Math.max(
          0,
          Math.round(impressions * targetCtr - clicks)
        );

        return {
          query,
          page,
          clicks,
          impressions,
          ctr: roundNum(ctr, 4),
          position: roundNum(position, 2),
          targetCtr,
          estimatedExtraClicks,
          reason:
            position <= 10
              ? "Page 1 ranking with low CTR — improve title & meta description"
              : "Close to Page 1 — strengthen content & internal links",
        };
      })
      .filter(
        (item) =>
          item.query &&
          item.impressions >= minImpressions &&
          item.ctr <= maxCtr &&
          item.position >= minPosition &&
          item.position <= maxPosition
      )
      .sort(
        (a, b) =>
          b.estimatedExtraClicks - a.estimatedExtraClicks ||
          b.impressions - a.impressions
      );

    return jsonNoStore({
      ok: true,
      data: {
        siteUrl,
        startDate,
        endDate,
        searchType,
        totalFound: matches.length,
        opportunities: matches.slice(0, limit),
      },
    });
  } catch (error) {
    logRouteError("search-console:opportunities", error);
    return NextResponse.json(
      { ok: false, message: "Unable to fetch SEO opportunities" },
      { status: 500 }
    );
  }
}
