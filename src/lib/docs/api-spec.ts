export type HttpMethod = "GET" | "POST" | "DELETE";

export type AuthType = "none" | "bearer" | "cookie";

export type ApiTag = "Health" | "Auth" | "Search Console";

export interface QueryParamSpec {
  name: string;
  type: "string" | "integer";
  required: boolean;
  description: string;
  example?: string;
}

export interface BodyFieldSpec {
  name: string;
  type: string;
  required: boolean;
  description: string;
  defaultValue?: string;
  constraints?: string;
  enumValues?: string[];
}

export interface ResponseSpec {
  status: number;
  description: string;
  example: Record<string, unknown>;
}

export interface EndpointSpec {
  id: string;
  tag: ApiTag;
  method: HttpMethod;
  path: string;
  summary: string;
  description: string;
  auth: AuthType;
  authNote?: string;
  isRedirect?: boolean;
  openInBrowser?: boolean;
  queryParams?: QueryParamSpec[];
  bodyFields?: BodyFieldSpec[];
  exampleBody?: Record<string, unknown>;
  responses: ResponseSpec[];
}

export const API_INFO = {
  title: "Nexnify Analytics API",
  version: "1.0.0",
  description:
    "Interactive development explorer for Nexnify Analytics REST API endpoints (Health, Google OAuth, and Search Console).",
  defaultBaseUrl: "http://localhost:3001",
} as const;

export const API_TAGS: { name: ApiTag; description: string }[] = [
  {
    name: "Health",
    description: "Service health and PostgreSQL connectivity checks",
  },
  {
    name: "Auth",
    description: "Google OAuth 2.0 flow, session exchange, profile, and logout",
  },
  {
    name: "Search Console",
    description: "Sites, sitemaps, search analytics, and URL inspection",
  },
];

export const API_ENDPOINTS: EndpointSpec[] = [
  {
    id: "health-check",
    tag: "Health",
    method: "GET",
    path: "/api/v1/health",
    summary: "Check service and database health",
    description:
      "Runs a lightweight PostgreSQL query (`SELECT 1`) and returns current service availability.",
    auth: "none",
    responses: [
      {
        status: 200,
        description: "Service and database are connected",
        example: {
          ok: true,
          service: "nexnify-analytics-api",
          database: "connected",
          timestamp: "2026-12-29T16:40:00.000Z",
        },
      },
      {
        status: 503,
        description: "Database is unreachable or disconnected",
        example: {
          ok: false,
          service: "nexnify-analytics-api",
          database: "disconnected",
          timestamp: "2026-12-29T16:40:00.000Z",
        },
      },
    ],
  },
  {
    id: "auth-google-start",
    tag: "Auth",
    method: "GET",
    path: "/api/v1/auth/google",
    summary: "Start Google OAuth authorization",
    description:
      "Generates a CSRF OAuth state, stores it in an `HttpOnly` cookie (`nexnify_google_oauth_state`, maxAge 600s, path `/api/v1/auth/google/callback`), and redirects to Google consent screen with `openid`, `email`, `profile`, and `webmasters.readonly` scopes. In development, passing `?mode=dev` opens a local dev callback page so you can exchange the handoff code without Expo installed.",
    auth: "none",
    isRedirect: true,
    openInBrowser: true,
    queryParams: [
      {
        name: "mode",
        type: "string",
        required: false,
        description:
          "Development only: set to `dev` to inspect/exchange the handoff code in the browser instead of redirecting to `nexnifyanyalytics://`",
        example: "dev",
      },
    ],
    responses: [
      {
        status: 307,
        description: "Redirects to Google OAuth authorization URL",
        example: {
          location: "https://accounts.google.com/o/oauth2/v2/auth?...",
        },
      },
      {
        status: 500,
        description: "Unable to initialize Google OAuth flow",
        example: {
          ok: false,
          message: "Unable to start Google authorization",
        },
      },
    ],
  },
  {
    id: "auth-google-callback",
    tag: "Auth",
    method: "GET",
    path: "/api/v1/auth/google/callback",
    summary: "Handle Google OAuth callback",
    description:
      "Validates `code`, `state`, and the `nexnify_google_oauth_state` cookie, exchanges tokens with Google, upserts user & encrypted tokens in PostgreSQL, clears the state cookie, and redirects to `nexnifyanyalytics://oauth/callback` with a one-time handoff `code`.",
    auth: "cookie",
    authNote: "Cookie: nexnify_google_oauth_state=<state>",
    isRedirect: true,
    queryParams: [
      {
        name: "code",
        type: "string",
        required: true,
        description: "Authorization code returned by Google OAuth",
        example: "4/0AeanS0example_google_code",
      },
      {
        name: "state",
        type: "string",
        required: true,
        description: "CSRF state token matching the OAuth state cookie",
        example: "example-oauth-state-token",
      },
    ],
    responses: [
      {
        status: 307,
        description: "Redirects to mobile app deep link callback",
        example: {
          location: "nexnifyanyalytics://oauth/callback?code=<handoffCode>",
        },
      },
    ],
  },
  {
    id: "auth-google-exchange",
    tag: "Auth",
    method: "POST",
    path: "/api/v1/auth/google/exchange",
    summary: "Exchange OAuth handoff code for session token",
    description:
      "Consumes the one-time handoff code received at `nexnifyanyalytics://oauth/callback?code=...` and issues a 30-day Bearer session token.",
    auth: "none",
    bodyFields: [
      {
        name: "code",
        type: "string",
        required: true,
        description: "One-time OAuth handoff code from the app callback",
        constraints: "min 32, max 256 chars",
      },
    ],
    exampleBody: {
      code: "replace_with_32_to_256_char_oauth_handoff_code",
    },
    responses: [
      {
        status: 200,
        description: "Session token created",
        example: {
          ok: true,
          message: "Authentication successful",
          data: {
            sessionToken: "<bearer-session-token>",
            tokenType: "Bearer",
            expiresIn: 2592000,
          },
        },
      },
      {
        status: 400,
        description: "Body failed Zod validation",
        example: {
          ok: false,
          message: "Invalid request",
        },
      },
      {
        status: 401,
        description: "Handoff code is invalid, already used, or expired",
        example: {
          ok: false,
          message: "Invalid or expired authorization code",
        },
      },
      {
        status: 500,
        description: "Server error completing authentication",
        example: {
          ok: false,
          message: "Unable to complete authentication",
        },
      },
    ],
  },
  {
    id: "auth-me",
    tag: "Auth",
    method: "GET",
    path: "/api/v1/auth/me",
    summary: "Get current authenticated user",
    description:
      "Returns the authenticated user profile joined with their linked Google account metadata.",
    auth: "bearer",
    responses: [
      {
        status: 200,
        description: "User profile retrieved",
        example: {
          ok: true,
          data: {
            userId: "uuid",
            name: "Jane Doe",
            email: "jane@example.com",
            imageUrl: "https://lh3.googleusercontent.com/...",
            googleAccountId: "uuid",
            googleEmail: "jane@example.com",
          },
        },
      },
      {
        status: 401,
        description: "Missing, invalid, or expired Bearer token",
        example: {
          ok: false,
          message: "Authentication required",
        },
      },
      {
        status: 404,
        description: "Linked account not found",
        example: {
          ok: false,
          message: "Account not found",
        },
      },
      {
        status: 500,
        description: "Server error fetching user profile",
        example: {
          ok: false,
          message: "Unable to fetch user profile",
        },
      },
    ],
  },
  {
    id: "auth-logout",
    tag: "Auth",
    method: "POST",
    path: "/api/v1/auth/logout",
    summary: "Revoke current Bearer session",
    description:
      "Revokes the Bearer token provided in the `Authorization` header so it can no longer be used.",
    auth: "bearer",
    responses: [
      {
        status: 200,
        description: "Session revoked",
        example: {
          ok: true,
          message: "Logged out successfully",
        },
      },
      {
        status: 401,
        description: "Missing, invalid, or already revoked Bearer token",
        example: {
          ok: false,
          message: "Invalid or already revoked session",
        },
      },
      {
        status: 500,
        description: "Server error revoking session",
        example: {
          ok: false,
          message: "Unable to logout",
        },
      },
    ],
  },
  {
    id: "sc-sites",
    tag: "Search Console",
    method: "GET",
    path: "/api/v1/search-console/sites",
    summary: "List and sync Search Console sites",
    description:
      "Fetches all verified properties from Google Search Console (`webmasters.v3`) and upserts them into PostgreSQL. Call this first before querying sitemaps, analytics, or URL inspection.",
    auth: "bearer",
    responses: [
      {
        status: 200,
        description: "Search Console properties retrieved and synced",
        example: {
          ok: true,
          data: {
            total: 1,
            sites: [
              {
                siteUrl: "sc-domain:example.com",
                permissionLevel: "siteOwner",
              },
            ],
          },
        },
      },
      {
        status: 401,
        description: "Missing, invalid, or expired Bearer token",
        example: {
          ok: false,
          message: "Authentication required",
        },
      },
      {
        status: 404,
        description: "Google account not found",
        example: {
          ok: false,
          message: "Google account not found",
        },
      },
      {
        status: 500,
        description: "Failed to fetch sites from Search Console",
        example: {
          ok: false,
          message: "Unable to fetch Search Console sites",
        },
      },
    ],
  },
  {
    id: "sc-sitemaps",
    tag: "Search Console",
    method: "GET",
    path: "/api/v1/search-console/sitemaps",
    summary: "List sitemaps for a site",
    description:
      "Returns submitted sitemaps from Google Search Console for a site previously synced to the user's account.",
    auth: "bearer",
    queryParams: [
      {
        name: "siteUrl",
        type: "string",
        required: true,
        description:
          "Domain property (`sc-domain:example.com`) or URL-prefix property (`https://example.com/`)",
        example: "sc-domain:example.com",
      },
    ],
    responses: [
      {
        status: 200,
        description: "Sitemaps fetched",
        example: {
          ok: true,
          data: {
            siteUrl: "sc-domain:example.com",
            total: 1,
            sitemaps: [
              {
                path: "https://example.com/sitemap.xml",
                isPending: false,
              },
            ],
          },
        },
      },
      {
        status: 400,
        description: "Missing or invalid `siteUrl` query parameter",
        example: {
          ok: false,
          message: "Valid siteUrl is required",
        },
      },
      {
        status: 401,
        description: "Missing, invalid, or expired Bearer token",
        example: {
          ok: false,
          message: "Authentication required",
        },
      },
      {
        status: 403,
        description: "Site not synced or not owned by authenticated user",
        example: {
          ok: false,
          message: "Site not found or access denied",
        },
      },
      {
        status: 404,
        description: "Google account not found",
        example: {
          ok: false,
          message: "Google account not found",
        },
      },
      {
        status: 500,
        description: "Failed to fetch sitemaps from Search Console",
        example: {
          ok: false,
          message: "Unable to fetch Search Console sitemaps",
        },
      },
    ],
  },
  {
    id: "sc-analytics",
    tag: "Search Console",
    method: "POST",
    path: "/api/v1/search-console/analytics",
    summary: "Query Search Console analytics",
    description:
      "Calls Google Search Console `searchanalytics.query` for an authorized site and date range.",
    auth: "bearer",
    bodyFields: [
      {
        name: "siteUrl",
        type: "string",
        required: true,
        description: "Authorized Search Console property URL",
        constraints: "min 1, max 2048 chars",
      },
      {
        name: "startDate",
        type: "string",
        required: true,
        description: "Inclusive start date (must be <= endDate)",
        constraints: "YYYY-MM-DD",
      },
      {
        name: "endDate",
        type: "string",
        required: true,
        description: "Inclusive end date",
        constraints: "YYYY-MM-DD",
      },
      {
        name: "dimensions",
        type: "string[]",
        required: false,
        description: "Grouping dimensions for rows",
        constraints: "max 6 items",
        enumValues: [
          "date",
          "query",
          "page",
          "country",
          "device",
          "searchAppearance",
        ],
      },
      {
        name: "searchType",
        type: "string",
        required: false,
        description: "Search vertical filter",
        defaultValue: '"web"',
        enumValues: [
          "web",
          "image",
          "video",
          "news",
          "discover",
          "googleNews",
        ],
      },
      {
        name: "rowLimit",
        type: "integer",
        required: false,
        description: "Maximum rows to return",
        defaultValue: "1000",
        constraints: "1 to 25000",
      },
      {
        name: "startRow",
        type: "integer",
        required: false,
        description: "Zero-based pagination offset",
        defaultValue: "0",
        constraints: ">= 0",
      },
    ],
    exampleBody: {
      siteUrl: "sc-domain:example.com",
      startDate: "2026-12-01",
      endDate: "2026-12-28",
      dimensions: ["query", "page"],
      searchType: "web",
      rowLimit: 25,
      startRow: 0,
    },
    responses: [
      {
        status: 200,
        description: "Analytics rows returned",
        example: {
          ok: true,
          data: {
            siteUrl: "sc-domain:example.com",
            startDate: "2026-12-01",
            endDate: "2026-12-28",
            rows: [
              {
                keys: ["example query", "https://example.com/"],
                clicks: 42,
                impressions: 510,
                ctr: 0.0823,
                position: 4.1,
              },
            ],
          },
        },
      },
      {
        status: 400,
        description: "Invalid payload or invalid date range",
        example: {
          ok: false,
          message: "Invalid analytics request",
        },
      },
      {
        status: 401,
        description: "Missing, invalid, or expired Bearer token",
        example: {
          ok: false,
          message: "Authentication required",
        },
      },
      {
        status: 403,
        description: "Site not synced or not owned by authenticated user",
        example: {
          ok: false,
          message: "Site not found or access denied",
        },
      },
      {
        status: 404,
        description: "Google account not found",
        example: {
          ok: false,
          message: "Google account not found",
        },
      },
      {
        status: 500,
        description: "Failed to fetch analytics from Search Console",
        example: {
          ok: false,
          message: "Unable to fetch Search Console analytics",
        },
      },
    ],
  },
  {
    id: "sc-url-inspection",
    tag: "Search Console",
    method: "POST",
    path: "/api/v1/search-console/url-inspection",
    summary: "Inspect a URL indexing status",
    description:
      "Calls Google Search Console URL Inspection API (`searchconsole.v1`) for an HTTP/HTTPS URL inside an authorized property.",
    auth: "bearer",
    bodyFields: [
      {
        name: "siteUrl",
        type: "string",
        required: true,
        description: "Authorized Search Console property URL",
        constraints: "min 1, max 2048 chars",
      },
      {
        name: "inspectionUrl",
        type: "string",
        required: true,
        description: "Full HTTP or HTTPS URL to inspect",
        constraints: "valid http(s) URL, max 2048 chars",
      },
      {
        name: "languageCode",
        type: "string",
        required: false,
        description: "BCP-47 language code for localized issue messages",
        defaultValue: '"en-US"',
        constraints: "min 2, max 20 chars",
      },
    ],
    exampleBody: {
      siteUrl: "sc-domain:example.com",
      inspectionUrl: "https://example.com/",
      languageCode: "en-US",
    },
    responses: [
      {
        status: 200,
        description: "URL inspection result returned",
        example: {
          ok: true,
          data: {
            inspectionResult: {
              inspectionResultLink: "https://search.google.com/search-console/...",
              indexStatusResult: {
                verdict: "PASS",
                coverageState: "Submitted and indexed",
              },
            },
          },
        },
      },
      {
        status: 400,
        description: "Invalid payload or non-HTTP(S) URL",
        example: {
          ok: false,
          message: "Invalid inspection request",
        },
      },
      {
        status: 401,
        description: "Missing, invalid, or expired Bearer token",
        example: {
          ok: false,
          message: "Authentication required",
        },
      },
      {
        status: 403,
        description: "Site not synced or not owned by authenticated user",
        example: {
          ok: false,
          message: "Site not found or access denied",
        },
      },
      {
        status: 404,
        description: "Google account not found",
        example: {
          ok: false,
          message: "Google account not found",
        },
      },
      {
        status: 500,
        description: "Failed to inspect URL",
        example: {
          ok: false,
          message: "Unable to inspect URL",
        },
      },
    ],
  },
  {
    id: "auth-sessions",
    tag: "Auth",
    method: "GET",
    path: "/api/v1/auth/sessions",
    summary: "List active sessions",
    description:
      "Lists all non-revoked, non-expired sessions for the authenticated user without exposing token hashes.",
    auth: "bearer",
    responses: [
      {
        status: 200,
        description: "Active sessions returned",
        example: {
          ok: true,
          data: {
            total: 1,
            sessions: [
              {
                id: "uuid",
                createdAt: "2026-12-30T05:00:00.000Z",
                lastUsedAt: "2026-12-30T05:10:00.000Z",
                expiresAt: "2027-01-29T05:00:00.000Z",
                isCurrent: true,
              },
            ],
          },
        },
      },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to fetch active sessions" } },
    ],
  },
  {
    id: "auth-logout-all",
    tag: "Auth",
    method: "POST",
    path: "/api/v1/auth/logout-all",
    summary: "Logout from all devices",
    description: "Revokes all active Bearer sessions linked to the authenticated Google account.",
    auth: "bearer",
    responses: [
      {
        status: 200,
        description: "All sessions revoked",
        example: {
          ok: true,
          message: "Logged out from all devices",
          data: { revokedCount: 2 },
        },
      },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to logout from all devices" } },
    ],
  },
  {
    id: "auth-disconnect",
    tag: "Auth",
    method: "DELETE",
    path: "/api/v1/auth/disconnect",
    summary: "Disconnect Google & delete account data",
    description:
      "Revokes the stored Google token (best effort) and deletes the Google account, synced sites, sessions, handoffs, and orphan user record.",
    auth: "bearer",
    responses: [
      {
        status: 200,
        description: "Account disconnected and deleted",
        example: {
          ok: true,
          message: "Google account disconnected and stored data deleted",
          data: { googleTokenRevoked: true },
        },
      },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to disconnect account" } },
    ],
  },
  {
    id: "sc-summary",
    tag: "Search Console",
    method: "POST",
    path: "/api/v1/search-console/summary",
    summary: "Dashboard KPIs, comparison & daily trend",
    description:
      "Returns current period totals, equal-length previous period totals, percentage changes, and daily trend rows in a single call.",
    auth: "bearer",
    bodyFields: [
      { name: "siteUrl", type: "string", required: true, description: "Authorized Search Console property URL" },
      { name: "startDate", type: "string", required: true, description: "Inclusive start date", constraints: "YYYY-MM-DD" },
      { name: "endDate", type: "string", required: true, description: "Inclusive end date", constraints: "YYYY-MM-DD" },
      {
        name: "searchType",
        type: "string",
        required: false,
        description: "Search vertical",
        defaultValue: '"web"',
        enumValues: ["web", "image", "video", "news", "discover", "googleNews"],
      },
    ],
    exampleBody: {
      siteUrl: "sc-domain:example.com",
      startDate: "2026-12-01",
      endDate: "2026-12-28",
      searchType: "web",
    },
    responses: [
      {
        status: 200,
        description: "Summary returned",
        example: {
          ok: true,
          data: {
            current: { clicks: 120, impressions: 3200, ctr: 0.0375, position: 8.4 },
            previous: { clicks: 95, impressions: 2800, ctr: 0.0339, position: 9.2 },
            change: { clicksDelta: 25, clicksPct: 26.32, impressionsDelta: 400, impressionsPct: 14.29, ctrDelta: 0.0036, ctrPct: 10.62, positionDelta: -0.8 },
            daily: [{ date: "2026-12-01", clicks: 4, impressions: 110, ctr: 0.0364, position: 8.9 }],
          },
        },
      },
      { status: 400, description: "Invalid request", example: { ok: false, message: "Invalid summary request" } },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 403, description: "Site access denied", example: { ok: false, message: "Site not found or access denied" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to fetch Search Console summary" } },
    ],
  },
  {
    id: "sc-movers",
    tag: "Search Console",
    method: "POST",
    path: "/api/v1/search-console/movers",
    summary: "Top gaining and dropping queries/pages",
    description:
      "Compares the selected period against the equal-length previous period and returns top winners and losers.",
    auth: "bearer",
    bodyFields: [
      { name: "siteUrl", type: "string", required: true, description: "Authorized Search Console property URL" },
      { name: "startDate", type: "string", required: true, description: "Inclusive start date", constraints: "YYYY-MM-DD" },
      { name: "endDate", type: "string", required: true, description: "Inclusive end date", constraints: "YYYY-MM-DD" },
      { name: "dimension", type: "string", required: false, description: "Dimension to compare", defaultValue: '"query"', enumValues: ["query", "page"] },
      { name: "searchType", type: "string", required: false, description: "Search vertical", defaultValue: '"web"', enumValues: ["web", "image", "video", "news", "discover", "googleNews"] },
      { name: "limit", type: "integer", required: false, description: "Max items per winners/losers list", defaultValue: "10", constraints: "1 to 50" },
    ],
    exampleBody: {
      siteUrl: "sc-domain:example.com",
      startDate: "2026-12-01",
      endDate: "2026-12-28",
      dimension: "query",
      searchType: "web",
      limit: 10,
    },
    responses: [
      {
        status: 200,
        description: "Winners and losers returned",
        example: {
          ok: true,
          data: { dimension: "query", winners: [], losers: [] },
        },
      },
      { status: 400, description: "Invalid request", example: { ok: false, message: "Invalid movers request" } },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 403, description: "Site access denied", example: { ok: false, message: "Site not found or access denied" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to fetch Search Console movers" } },
    ],
  },
  {
    id: "sc-opportunities",
    tag: "Search Console",
    method: "POST",
    path: "/api/v1/search-console/opportunities",
    summary: "Quick-win SEO opportunities (low CTR)",
    description:
      "Finds high-impression, low-CTR queries ranking near the top (default position 4–20) with estimated extra clicks.",
    auth: "bearer",
    bodyFields: [
      { name: "siteUrl", type: "string", required: true, description: "Authorized Search Console property URL" },
      { name: "startDate", type: "string", required: true, description: "Inclusive start date", constraints: "YYYY-MM-DD" },
      { name: "endDate", type: "string", required: true, description: "Inclusive end date", constraints: "YYYY-MM-DD" },
      { name: "searchType", type: "string", required: false, description: "Search vertical", defaultValue: '"web"', enumValues: ["web", "image", "video", "news", "discover", "googleNews"] },
      { name: "minImpressions", type: "integer", required: false, description: "Minimum impressions filter", defaultValue: "20" },
      { name: "maxCtr", type: "number", required: false, description: "Maximum CTR (0 to 1)", defaultValue: "0.05" },
      { name: "minPosition", type: "number", required: false, description: "Minimum average position", defaultValue: "4" },
      { name: "maxPosition", type: "number", required: false, description: "Maximum average position", defaultValue: "20" },
      { name: "limit", type: "integer", required: false, description: "Maximum results", defaultValue: "25", constraints: "1 to 100" },
    ],
    exampleBody: {
      siteUrl: "sc-domain:example.com",
      startDate: "2026-12-01",
      endDate: "2026-12-28",
      searchType: "web",
      minImpressions: 20,
      maxCtr: 0.05,
      minPosition: 4,
      maxPosition: 20,
      limit: 25,
    },
    responses: [
      {
        status: 200,
        description: "SEO opportunities returned",
        example: { ok: true, data: { totalFound: 0, opportunities: [] } },
      },
      { status: 400, description: "Invalid request", example: { ok: false, message: "Invalid opportunities request" } },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 403, description: "Site access denied", example: { ok: false, message: "Site not found or access denied" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to fetch SEO opportunities" } },
    ],
  },
  {
    id: "sc-insights",
    tag: "Search Console",
    method: "POST",
    path: "/api/v1/search-console/insights",
    summary: "Free rule-based SEO insight cards",
    description:
      "Generates actionable SEO insights (traffic trend, top keyword, CTR quick win, zero-click queries, mobile vs desktop split) using zero paid AI APIs.",
    auth: "bearer",
    bodyFields: [
      { name: "siteUrl", type: "string", required: true, description: "Authorized Search Console property URL" },
      { name: "startDate", type: "string", required: true, description: "Inclusive start date", constraints: "YYYY-MM-DD" },
      { name: "endDate", type: "string", required: true, description: "Inclusive end date", constraints: "YYYY-MM-DD" },
      { name: "searchType", type: "string", required: false, description: "Search vertical", defaultValue: '"web"', enumValues: ["web", "image", "video", "news", "discover", "googleNews"] },
    ],
    exampleBody: {
      siteUrl: "sc-domain:example.com",
      startDate: "2026-12-01",
      endDate: "2026-12-28",
      searchType: "web",
    },
    responses: [
      {
        status: 200,
        description: "Insight cards returned",
        example: { ok: true, data: { engine: "rule-based-free", totalInsights: 0, insights: [] } },
      },
      { status: 400, description: "Invalid request", example: { ok: false, message: "Invalid insights request" } },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 403, description: "Site access denied", example: { ok: false, message: "Site not found or access denied" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to generate Search Console insights" } },
    ],
  },
  {
    id: "sc-sitemaps-detail",
    tag: "Search Console",
    method: "GET",
    path: "/api/v1/search-console/sitemaps/detail",
    summary: "Get sitemap errors and warnings detail",
    description:
      "Calls Google Search Console `sitemaps.get` for a specific sitemap URL inside an authorized property.",
    auth: "bearer",
    queryParams: [
      { name: "siteUrl", type: "string", required: true, description: "Authorized Search Console property URL", example: "sc-domain:example.com" },
      { name: "feedpath", type: "string", required: true, description: "Full HTTP(S) URL of the sitemap", example: "https://example.com/sitemap.xml" },
    ],
    responses: [
      {
        status: 200,
        description: "Sitemap details returned",
        example: { ok: true, data: { siteUrl: "sc-domain:example.com", feedpath: "https://example.com/sitemap.xml", sitemap: {} } },
      },
      { status: 400, description: "Invalid siteUrl or feedpath", example: { ok: false, message: "Valid sitemap feedpath URL is required" } },
      { status: 401, description: "Unauthorized", example: { ok: false, message: "Authentication required" } },
      { status: 403, description: "Site access denied", example: { ok: false, message: "Site not found or access denied" } },
      { status: 500, description: "Server error", example: { ok: false, message: "Unable to fetch sitemap details" } },
    ],
  },
];

export function buildOpenApiDocument(baseUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const endpoint of API_ENDPOINTS) {
    const methodKey = endpoint.method.toLowerCase();
    paths[endpoint.path] ??= {};

    const parameters = (endpoint.queryParams ?? []).map((param) => ({
      name: param.name,
      in: "query",
      required: param.required,
      description: param.description,
      schema: { type: param.type },
      ...(param.example !== undefined ? { example: param.example } : {}),
    }));

    const responses: Record<string, unknown> = {};
    for (const res of endpoint.responses) {
      responses[String(res.status)] = {
        description: res.description,
        content: {
          "application/json": {
            example: res.example,
          },
        },
      };
    }

    const operation: Record<string, unknown> = {
      operationId: endpoint.id,
      tags: [endpoint.tag],
      summary: endpoint.summary,
      description: endpoint.description,
      responses,
    };

    if (parameters.length > 0) {
      operation.parameters = parameters;
    }

    if (endpoint.auth === "bearer") {
      operation.security = [{ bearerAuth: [] }];
    } else if (endpoint.auth === "cookie") {
      operation.security = [{ oauthStateCookie: [] }];
    }

    if (endpoint.bodyFields && endpoint.bodyFields.length > 0) {
      const properties: Record<string, unknown> = {};
      const required: string[] = [];

      for (const field of endpoint.bodyFields) {
        if (field.required) required.push(field.name);

        if (field.type === "string[]") {
          properties[field.name] = {
            type: "array",
            description: field.description,
            items: {
              type: "string",
              ...(field.enumValues ? { enum: field.enumValues } : {}),
            },
          };
        } else {
          properties[field.name] = {
            type:
              field.type === "integer"
                ? "integer"
                : field.type === "number"
                  ? "number"
                  : "string",
            description: field.description,
            ...(field.enumValues ? { enum: field.enumValues } : {}),
          };
        }
      }

      operation.requestBody = {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties,
              ...(required.length > 0 ? { required } : {}),
            },
            ...(endpoint.exampleBody ? { example: endpoint.exampleBody } : {}),
          },
        },
      };
    }

    paths[endpoint.path][methodKey] = operation;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: API_INFO.title,
      version: API_INFO.version,
      description: API_INFO.description,
    },
    servers: [{ url: baseUrl, description: "Local development server" }],
    tags: API_TAGS,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Session token from POST /api/v1/auth/google/exchange",
        },
        oauthStateCookie: {
          type: "apiKey",
          in: "cookie",
          name: "nexnify_google_oauth_state",
        },
      },
    },
    paths,
  };
}
