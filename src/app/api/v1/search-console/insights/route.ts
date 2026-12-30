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

const insightsSchema = z.object({
  siteUrl: z.string().min(1).max(2048),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  searchType: z
    .enum(["web", "image", "video", "news", "discover", "googleNews"])
    .default("web"),
});

type InsightCard = {
  id: string;
  severity: "positive" | "warning" | "opportunity" | "info";
  title: string;
  message: string;
  action: string;
  metric?: Record<string, string | number | null>;
};

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const json = await readJsonBody(request);
    if (!json.ok) return json.response;

    const validation = insightsSchema.safeParse(json.data);
    if (!validation.success) {
      return NextResponse.json(
        { ok: false, message: "Invalid insights request" },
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

    const [currentRes, previousRes, queryRes, deviceRes] = await Promise.all([
      searchConsole.searchanalytics.query({
        siteUrl,
        requestBody: { startDate, endDate, searchType },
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
          dimensions: ["query", "page"],
          searchType,
          rowLimit: 500,
        },
      }),
      searchConsole.searchanalytics.query({
        siteUrl,
        requestBody: {
          startDate,
          endDate,
          dimensions: ["device"],
          searchType,
          rowLimit: 10,
        },
      }),
    ]);

    const curRow = currentRes.data.rows?.[0];
    const prevRow = previousRes.data.rows?.[0];
    const curClicks = curRow?.clicks ?? 0;
    const prevClicks = prevRow?.clicks ?? 0;
    const curImpressions = curRow?.impressions ?? 0;
    const prevImpressions = prevRow?.impressions ?? 0;
    const curCtr = roundNum(curRow?.ctr ?? 0, 4);
    const curPos = roundNum(curRow?.position ?? 0, 2);
    const prevPos = roundNum(prevRow?.position ?? 0, 2);
    const clicksPct = pctChange(curClicks, prevClicks);
    const impressionsPct = pctChange(curImpressions, prevImpressions);

    const insights: InsightCard[] = [];

    if (curClicks === 0 && curImpressions === 0) {
      insights.push({
        id: "no-data",
        severity: "info",
        title: "No search traffic recorded yet",
        message: `No clicks or impressions were found between ${startDate} and ${endDate}.`,
        action:
          "Check sitemap submission and inspect your homepage URL to confirm indexing.",
      });
    } else if (clicksPct !== null && clicksPct >= 10) {
      insights.push({
        id: "traffic-growth",
        severity: "positive",
        title: `Clicks grew by ${clicksPct}%`,
        message: `Total clicks increased from ${prevClicks} to ${curClicks} compared to the previous ${previousRange.days} days.`,
        action:
          "Check the /movers endpoint to see which queries drove this growth and double down on similar topics.",
        metric: { currentClicks: curClicks, previousClicks: prevClicks, clicksPct },
      });
    } else if (clicksPct !== null && clicksPct <= -15) {
      insights.push({
        id: "traffic-drop",
        severity: "warning",
        title: `Clicks dropped by ${Math.abs(clicksPct)}%`,
        message: `Total clicks fell from ${prevClicks} to ${curClicks} compared to the previous ${previousRange.days} days.`,
        action:
          "Inspect top losing queries/pages in /movers and verify indexing status for dropped URLs.",
        metric: { currentClicks: curClicks, previousClicks: prevClicks, clicksPct },
      });
    } else {
      insights.push({
        id: "traffic-steady",
        severity: "info",
        title: "Search traffic is relatively stable",
        message: `${curClicks} clicks and ${curImpressions} impressions recorded over ${previousRange.days} days (avg position ${curPos}).`,
        action:
          "Focus on low-CTR quick wins to push impressions into higher click volume.",
        metric: {
          currentClicks: curClicks,
          currentImpressions: curImpressions,
          impressionsPct,
          avgCtr: curCtr,
          avgPosition: curPos,
          previousPosition: prevPos,
        },
      });
    }

    const queryRows = queryRes.data.rows ?? [];

    const topQuery = [...queryRows].sort(
      (a, b) => (b.clicks ?? 0) - (a.clicks ?? 0)
    )[0];
    if (topQuery && (topQuery.clicks ?? 0) > 0) {
      insights.push({
        id: "top-performer",
        severity: "positive",
        title: "Top performing keyword",
        message: `"${topQuery.keys?.[0]}" brought ${topQuery.clicks} clicks (${roundNum((topQuery.ctr ?? 0) * 100, 1)}% CTR at pos ${roundNum(topQuery.position ?? 0, 1)}).`,
        action:
          "Keep this page updated and add internal links from related articles to maintain rankings.",
        metric: {
          clicks: topQuery.clicks ?? 0,
          impressions: topQuery.impressions ?? 0,
          position: roundNum(topQuery.position ?? 0, 2),
        },
      });
    }

    const quickWin = queryRows
      .filter(
        (r) =>
          (r.impressions ?? 0) >= 20 &&
          (r.ctr ?? 0) <= 0.04 &&
          (r.position ?? 0) >= 4 &&
          (r.position ?? 0) <= 15
      )
      .sort((a, b) => (b.impressions ?? 0) - (a.impressions ?? 0))[0];

    if (quickWin) {
      insights.push({
        id: "ctr-quick-win",
        severity: "opportunity",
        title: "High-impression, low-CTR opportunity",
        message: `"${quickWin.keys?.[0]}" has ${quickWin.impressions} impressions at avg position ${roundNum(quickWin.position ?? 0, 1)} with only ${roundNum((quickWin.ctr ?? 0) * 100, 1)}% CTR.`,
        action:
          "Rewrite the page title and meta description to match search intent and boost click-through rate.",
        metric: {
          impressions: quickWin.impressions ?? 0,
          clicks: quickWin.clicks ?? 0,
          ctr: roundNum(quickWin.ctr ?? 0, 4),
          position: roundNum(quickWin.position ?? 0, 2),
        },
      });
    }

    const zeroClickHighImp = queryRows.filter(
      (r) => (r.clicks ?? 0) === 0 && (r.impressions ?? 0) >= 25
    ).length;
    if (zeroClickHighImp > 0) {
      insights.push({
        id: "zero-click-queries",
        severity: "opportunity",
        title: `${zeroClickHighImp} queries have visibility with 0 clicks`,
        message: `${zeroClickHighImp} queries got 25+ impressions without earning a single click.`,
        action:
          "Add clearer answers, FAQ/structured data, or better title hooks on matching pages.",
        metric: { count: zeroClickHighImp },
      });
    }

    const devices = deviceRes.data.rows ?? [];
    const mobile = devices.find((d) => d.keys?.[0] === "MOBILE");
    const desktop = devices.find((d) => d.keys?.[0] === "DESKTOP");
    if (mobile && desktop) {
      const mobileClicks = mobile.clicks ?? 0;
      const desktopClicks = desktop.clicks ?? 0;
      const total = mobileClicks + desktopClicks;
      if (total > 0) {
        const mobileShare = roundNum((mobileClicks / total) * 100, 1);
        insights.push({
          id: "device-split",
          severity: "info",
          title: `Mobile drives ${mobileShare}% of clicks`,
          message: `Mobile: ${mobileClicks} clicks (pos ${roundNum(mobile.position ?? 0, 1)}) vs Desktop: ${desktopClicks} clicks (pos ${roundNum(desktop.position ?? 0, 1)}).`,
          action:
            (mobile.position ?? 0) - (desktop.position ?? 0) > 2
              ? "Your mobile rankings lag behind desktop — review mobile speed and Core Web Vitals."
              : "Keep mobile UX fast and readable to protect your primary traffic source.",
          metric: { mobileClicks, desktopClicks, mobileSharePct: mobileShare },
        });
      }
    }

    return jsonNoStore({
      ok: true,
      data: {
        siteUrl,
        searchType,
        period: { startDate, endDate },
        previousPeriod: {
          startDate: previousRange.startDate,
          endDate: previousRange.endDate,
        },
        engine: "rule-based-free",
        totalInsights: insights.length,
        insights,
      },
    });
  } catch (error) {
    logRouteError("search-console:insights", error);
    return NextResponse.json(
      { ok: false, message: "Unable to generate Search Console insights" },
      { status: 500 }
    );
  }
}
