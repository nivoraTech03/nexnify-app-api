import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  authenticateAccount,
  authorizeSearchConsoleSite,
  createWebmastersClient,
  getPreviousDateRange,
  isValidDateString,
  isValidSiteUrl,
  jsonNoStore,
  logRouteError,
  pctChange,
  readJsonBody,
  roundNum,
} from "@/src/lib/search-console/auth-and-site";

const moversSchema = z.object({
  siteUrl: z.string().min(1).max(2048),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dimension: z.enum(["query", "page"]).default("query"),
  searchType: z
    .enum(["web", "image", "video", "news", "discover", "googleNews"])
    .default("web"),
  limit: z.number().int().min(1).max(50).default(10),
});

type RowMetrics = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const json = await readJsonBody(request);
    if (!json.ok) return json.response;

    const validation = moversSchema.safeParse(json.data);
    if (!validation.success) {
      return NextResponse.json(
        { ok: false, message: "Invalid movers request" },
        { status: 400 }
      );
    }

    const { siteUrl, startDate, endDate, dimension, searchType, limit } =
      validation.data;

    if (!isValidSiteUrl(siteUrl)) {
      return NextResponse.json(
        { ok: false, message: "Valid siteUrl is required" },
        { status: 400 }
      );
    }

    if (
      !isValidDateString(startDate) ||
      !isValidDateString(endDate) ||
      startDate > endDate
    ) {
      return NextResponse.json(
        { ok: false, message: "Invalid date range" },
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

    const previousRange = getPreviousDateRange(startDate, endDate);
    const searchConsole = await createWebmastersClient(
      auth.account.googleAccountId
    );

    const [currentRes, previousRes] = await Promise.all([
      searchConsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate,
          endDate,
          dimensions: [dimension],
          searchType,
          rowLimit: 1000,
        },
      }),
      searchConsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate: previousRange.startDate,
          endDate: previousRange.endDate,
          dimensions: [dimension],
          searchType,
          rowLimit: 1000,
        },
      }),
    ]);

    const currentMap = new Map<string, RowMetrics>();
    for (const row of currentRes.data.rows ?? []) {
      const key = row.keys?.[0];
      if (!key) continue;
      currentMap.set(key, {
        clicks: row.clicks ?? 0,
        impressions: row.impressions ?? 0,
        ctr: row.ctr ?? 0,
        position: row.position ?? 0,
      });
    }

    const previousMap = new Map<string, RowMetrics>();
    for (const row of previousRes.data.rows ?? []) {
      const key = row.keys?.[0];
      if (!key) continue;
      previousMap.set(key, {
        clicks: row.clicks ?? 0,
        impressions: row.impressions ?? 0,
        ctr: row.ctr ?? 0,
        position: row.position ?? 0,
      });
    }

    const allKeys = new Set([...currentMap.keys(), ...previousMap.keys()]);
    const zero: RowMetrics = { clicks: 0, impressions: 0, ctr: 0, position: 0 };

    const items = Array.from(allKeys).map((key) => {
      const cur = currentMap.get(key) ?? zero;
      const prev = previousMap.get(key) ?? zero;
      const clicksDelta = cur.clicks - prev.clicks;
      const impressionsDelta = cur.impressions - prev.impressions;

      return {
        key,
        currentClicks: cur.clicks,
        previousClicks: prev.clicks,
        clicksDelta,
        clicksPct: pctChange(cur.clicks, prev.clicks),
        currentImpressions: cur.impressions,
        previousImpressions: prev.impressions,
        impressionsDelta,
        currentCtr: roundNum(cur.ctr, 4),
        currentPosition: roundNum(cur.position, 2),
        previousPosition: roundNum(prev.position, 2),
        positionDelta:
          cur.position > 0 && prev.position > 0
            ? roundNum(cur.position - prev.position, 2)
            : null,
      };
    });

    const winners = items
      .filter((item) => item.clicksDelta > 0)
      .sort(
        (a, b) =>
          b.clicksDelta - a.clicksDelta ||
          b.impressionsDelta - a.impressionsDelta
      )
      .slice(0, limit);

    const losers = items
      .filter((item) => item.clicksDelta < 0)
      .sort(
        (a, b) =>
          a.clicksDelta - b.clicksDelta ||
          a.impressionsDelta - b.impressionsDelta
      )
      .slice(0, limit);

    return jsonNoStore({
      ok: true,
      data: {
        siteUrl,
        dimension,
        searchType,
        period: { startDate, endDate },
        previousPeriod: {
          startDate: previousRange.startDate,
          endDate: previousRange.endDate,
        },
        winners,
        losers,
      },
    });
  } catch (error) {
    logRouteError("search-console:movers", error);
    return NextResponse.json(
      { ok: false, message: "Unable to fetch Search Console movers" },
      { status: 500 }
    );
  }
}
