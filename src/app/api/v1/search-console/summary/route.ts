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

const summarySchema = z.object({
  siteUrl: z.string().min(1).max(2048),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  searchType: z
    .enum(["web", "image", "video", "news", "discover", "googleNews"])
    .default("web"),
});

type MetricTotals = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

function extractTotals(
  row?: {
    clicks?: number | null;
    impressions?: number | null;
    ctr?: number | null;
    position?: number | null;
  }
): MetricTotals {
  return {
    clicks: row?.clicks ?? 0,
    impressions: row?.impressions ?? 0,
    ctr: roundNum(row?.ctr ?? 0, 4),
    position: roundNum(row?.position ?? 0, 2),
  };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const json = await readJsonBody(request);
    if (!json.ok) return json.response;

    const validation = summarySchema.safeParse(json.data);
    if (!validation.success) {
      return NextResponse.json(
        { ok: false, message: "Invalid summary request" },
        { status: 400 }
      );
    }

    const { siteUrl, startDate, endDate, searchType } = validation.data;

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

    const [currentTotalsRes, previousTotalsRes, dailyRes] = await Promise.all([
      searchConsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate,
          endDate,
          searchType,
        },
      }),
      searchConsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate: previousRange.startDate,
          endDate: previousRange.endDate,
          searchType,
        },
      }),
      searchConsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate,
          endDate,
          dimensions: ["date"],
          searchType,
          rowLimit: 500,
        },
      }),
    ]);

    const current = extractTotals(currentTotalsRes.data.rows?.[0]);
    const previous = extractTotals(previousTotalsRes.data.rows?.[0]);

    const daily = (dailyRes.data.rows ?? [])
      .map((row) => ({
        date: row.keys?.[0] ?? "",
        clicks: row.clicks ?? 0,
        impressions: row.impressions ?? 0,
        ctr: roundNum(row.ctr ?? 0, 4),
        position: roundNum(row.position ?? 0, 2),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    return jsonNoStore({
      ok: true,
      data: {
        siteUrl,
        searchType,
        period: { startDate, endDate, days: previousRange.days },
        previousPeriod: {
          startDate: previousRange.startDate,
          endDate: previousRange.endDate,
          days: previousRange.days,
        },
        current,
        previous,
        change: {
          clicksDelta: current.clicks - previous.clicks,
          clicksPct: pctChange(current.clicks, previous.clicks),
          impressionsDelta: current.impressions - previous.impressions,
          impressionsPct: pctChange(current.impressions, previous.impressions),
          ctrDelta: roundNum(current.ctr - previous.ctr, 4),
          ctrPct: pctChange(current.ctr, previous.ctr),
          positionDelta: roundNum(current.position - previous.position, 2),
        },
        daily,
      },
    });
  } catch (error) {
    logRouteError("search-console:summary", error);
    return NextResponse.json(
      { ok: false, message: "Unable to fetch Search Console summary" },
      { status: 500 }
    );
  }
}
