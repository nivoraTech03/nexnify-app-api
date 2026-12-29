import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { and, eq, ne } from "drizzle-orm";

import { requireDb } from "@/src/db";
import { users } from "@/src/db/schema/users";
import { googleAccounts } from "@/src/db/schema/google-accounts";

import { getGoogleOAuthConfig } from "@/src/lib/google";
import { verifyGoogleIdentity } from "@/src/lib/google/verify-google-identity";

import { encryptToken } from "@/src/lib/security/token-encryption";
import { consumeOAuthState } from "@/src/lib/security/oauth-state";
import { createOAuthHandoff } from "@/src/lib/security/oauth-handoff";

const STATE_COOKIE = "nexnify_google_oauth_state";
const DEV_MODE_COOKIE = "nexnify_oauth_dev_mode";
const COOKIE_PATH = "/api/v1/auth/google/callback";
const REQUIRED_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const APP_CALLBACK_URI = "nexnifyanyalytics://oauth/callback";

class OAuthFlowError extends Error {
  constructor(
    public readonly safeCode: string,
    message: string
  ) {
    super(message);
    this.name = "OAuthFlowError";
  }
}

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function sanitizeText(value: unknown, maxLen = 160): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
}

function extractSanitizedError(error: unknown): Record<string, string | number> {
  const info: Record<string, string | number> = {};

  if (error instanceof Error) {
    info.name = sanitizeText(error.name, 64);
    info.message = sanitizeText(error.message, 160);
  }

  if (typeof error === "object" && error !== null) {
    const errObj = error as {
      code?: unknown;
      status?: unknown;
      response?: {
        status?: unknown;
        data?: {
          error?: unknown;
          error_description?: unknown;
        };
      };
    };

    if (typeof errObj.code === "string" || typeof errObj.code === "number") {
      info.code =
        typeof errObj.code === "string"
          ? sanitizeText(errObj.code, 64)
          : errObj.code;
    }

    const httpStatus = errObj.response?.status ?? errObj.status;
    if (typeof httpStatus === "number") {
      info.httpStatus = httpStatus;
    }

    const oauthError = errObj.response?.data?.error;
    if (typeof oauthError === "string") {
      info.oauthError = sanitizeText(oauthError, 64);
    }

    const oauthDescription = errObj.response?.data?.error_description;
    if (typeof oauthDescription === "string") {
      info.oauthErrorDescription = sanitizeText(oauthDescription, 160);
    }
  }

  return info;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clearOAuthCookies(
  response: NextResponse,
  isSecureCookie: boolean
): void {
  response.cookies.set(STATE_COOKIE, "", {
    httpOnly: true,
    secure: isSecureCookie,
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: 0,
  });

  if (process.env.NODE_ENV === "development") {
    response.cookies.set(DEV_MODE_COOKIE, "", {
      httpOnly: true,
      secure: isSecureCookie,
      sameSite: "lax",
      path: COOKIE_PATH,
      maxAge: 0,
    });
  }
}

function redirectToApp(
  params: { code?: string; error?: string },
  isSecureCookie: boolean
): NextResponse {
  const url = new URL(APP_CALLBACK_URI);

  if (params.code) {
    url.searchParams.set("code", params.code);
  }

  if (params.error) {
    url.searchParams.set("error", params.error);
  }

  const response = NextResponse.redirect(url);
  clearOAuthCookies(response, isSecureCookie);
  return response;
}

function renderDevErrorHtml(
  stage: string,
  errorCode: string,
  isSecureCookie: boolean
): NextResponse {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>OAuth Callback Error (DEV)</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#fff;color:#18181b;margin:0;padding:40px 20px}
    .card{max-width:560px;margin:0 auto;border:1px solid #fecdd3;background:#fff1f2;border-radius:10px;padding:24px}
    h1{font-size:18px;margin:0 0 8px;color:#9f1239}
    p{font-size:13px;line-height:1.5;margin:6px 0}
    code{font-family:ui-monospace,monospace;background:#fff;border:1px solid #fecdd3;padding:2px 6px;border-radius:4px;font-size:12px}
    a{display:inline-block;margin-top:16px;font-size:13px;color:#0284c7;text-decoration:none;font-weight:600}
  </style>
</head>
<body>
  <div class="card">
    <h1>Google OAuth Callback Failed (DEV ONLY)</h1>
    <p>Stage: <code>${escapeHtml(stage)}</code></p>
    <p>Error: <code>${escapeHtml(errorCode)}</code></p>
    <p>Check your Next.js server terminal for sanitized details. No tokens, codes, or secrets are logged.</p>
    <a href="/">&larr; Back to API Explorer</a>
  </div>
  <script>history.replaceState({}, "", "/api/v1/auth/google/callback");</script>
</body>
</html>`;

  const response = new NextResponse(html, {
    status: 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  clearOAuthCookies(response, isSecureCookie);
  return response;
}

function renderDevSuccessHtml(
  handoffCode: string,
  isSecureCookie: boolean
): NextResponse {
  const safeCodeJson = JSON.stringify(handoffCode).replace(/</g, "\\u003c");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>OAuth Connected (DEV)</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#fff;color:#18181b;margin:0;padding:40px 20px}
    .card{max-width:600px;margin:0 auto;border:1px solid #d4d4d8;border-radius:10px;padding:24px}
    h1{font-size:18px;margin:0 0 6px;color:#047857}
    p{font-size:13px;color:#52525b;line-height:1.5;margin:6px 0}
    label{display:block;font-size:12px;font-weight:600;margin:16px 0 6px;color:#3f3f46}
    .row{display:flex;gap:8px}
    input{flex:1;font-family:ui-monospace,monospace;font-size:12px;padding:8px 10px;border:1px solid #d4d4d8;border-radius:6px;background:#fafafa}
    button{cursor:pointer;font-size:12px;font-weight:600;padding:8px 12px;border-radius:6px;border:1px solid #d4d4d8;background:#fff;color:#18181b}
    button.primary{background:#059669;border-color:#059669;color:#fff;margin-top:14px}
    pre{font-family:ui-monospace,monospace;font-size:12px;background:#f4f4f5;border:1px solid #e4e4e7;border-radius:6px;padding:12px;overflow:auto;display:none}
    a{display:inline-block;margin-top:16px;font-size:13px;color:#0284c7;text-decoration:none;font-weight:600}
  </style>
</head>
<body>
  <div class="card">
    <h1>Google OAuth Connected (DEV ONLY)</h1>
    <p>Handoff code generated (expires in 120 seconds, single use). The URL query parameters have been cleared from your browser address bar.</p>
    <label for="handoff">One-time handoff code</label>
    <div class="row">
      <input id="handoff" type="password" readonly />
      <button type="button" id="toggleHandoff">Show</button>
      <button type="button" id="copyHandoff">Copy</button>
    </div>
    <button type="button" class="primary" id="exchangeBtn">Exchange for Session Token</button>
    <pre id="result"></pre>
    <div id="sessionRow" style="display:none">
      <label for="session">Bearer session token</label>
      <div class="row">
        <input id="session" type="password" readonly />
        <button type="button" id="toggleSession">Show</button>
        <button type="button" id="copySession">Copy</button>
      </div>
    </div>
    <a href="/">&larr; Back to API Explorer</a>
  </div>
  <script>
    history.replaceState({}, "", "/api/v1/auth/google/callback");
    const handoffCode = ${safeCodeJson};
    const handoffInput = document.getElementById("handoff");
    handoffInput.value = handoffCode;

    document.getElementById("toggleHandoff").onclick = (e) => {
      const hidden = handoffInput.type === "password";
      handoffInput.type = hidden ? "text" : "password";
      e.target.textContent = hidden ? "Hide" : "Show";
    };
    document.getElementById("copyHandoff").onclick = async (e) => {
      await navigator.clipboard.writeText(handoffCode);
      e.target.textContent = "Copied!";
      setTimeout(() => (e.target.textContent = "Copy"), 1500);
    };

    document.getElementById("exchangeBtn").onclick = async (e) => {
      const btn = e.target;
      const result = document.getElementById("result");
      btn.disabled = true;
      btn.textContent = "Exchanging...";
      try {
        const res = await fetch("/api/v1/auth/google/exchange", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: handoffCode }),
          cache: "no-store",
        });
        const data = await res.json();
        result.style.display = "block";
        if (res.ok && data?.data?.sessionToken) {
          result.textContent = "Session created (expiresIn: " + data.data.expiresIn + "s). Paste the Bearer token into the API Explorer.";
          const sessionInput = document.getElementById("session");
          sessionInput.value = data.data.sessionToken;
          document.getElementById("sessionRow").style.display = "block";
          document.getElementById("toggleSession").onclick = (ev) => {
            const hidden = sessionInput.type === "password";
            sessionInput.type = hidden ? "text" : "password";
            ev.target.textContent = hidden ? "Hide" : "Show";
          };
          document.getElementById("copySession").onclick = async (ev) => {
            await navigator.clipboard.writeText(data.data.sessionToken);
            ev.target.textContent = "Copied!";
            setTimeout(() => (ev.target.textContent = "Copy"), 1500);
          };
          btn.textContent = "Exchanged";
        } else {
          result.textContent = JSON.stringify(data, null, 2);
          btn.disabled = false;
          btn.textContent = "Exchange for Session Token";
        }
      } catch (err) {
        result.style.display = "block";
        result.textContent = "Exchange failed: " + (err instanceof Error ? err.message : String(err));
        btn.disabled = false;
        btn.textContent = "Exchange for Session Token";
      }
    };
  </script>
</body>
</html>`;

  const response = new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
  clearOAuthCookies(response, isSecureCookie);
  return response;
}

export async function GET(request: NextRequest) {
  const isDevMode =
    process.env.NODE_ENV === "development" &&
    request.cookies.get(DEV_MODE_COOKIE)?.value === "1";

  let isSecureCookie = false;
  let stage = "config";

  const fail = (errorCode: string, details?: Record<string, string | number>) => {
    console.error(
      `[oauth:callback] Authorization failed ${JSON.stringify({
        stage,
        errorCode,
        isDevMode,
        cookieNames: request.cookies.getAll().map((c) => c.name),
        host: request.headers.get("host"),
        origin: request.nextUrl.origin,
        referer: request.headers.get("referer")
          ? sanitizeText(request.headers.get("referer")!, 80)
          : null,
        secFetchSite: request.headers.get("sec-fetch-site"),
        secFetchMode: request.headers.get("sec-fetch-mode"),
        userAgent: (request.headers.get("user-agent") ?? "").slice(0, 48),
        ...(details ?? {}),
      })}`
    );

    if (isDevMode) {
      return renderDevErrorHtml(stage, errorCode, isSecureCookie);
    }

    return redirectToApp({ error: errorCode }, isSecureCookie);
  };

  try {
    const config = getGoogleOAuthConfig();
    isSecureCookie = config.redirectUri.startsWith("https://");

    const { searchParams } = request.nextUrl;

    stage = "google_error_param";
    const googleError = searchParams.get("error");
    if (googleError) {
      const sanitizedGoogleError = sanitizeText(googleError, 64);
      const safeErrorCode =
        sanitizedGoogleError === "access_denied"
          ? "access_denied"
          : "authorization_failed";
      return fail(safeErrorCode, {
        googleError: sanitizedGoogleError,
      });
    }

    stage = "callback_params";
    const code = searchParams.get("code");
    const state = searchParams.get("state");
    const cookieState = request.cookies.get(STATE_COOKIE)?.value;

    if (!code) {
      return fail("missing_code");
    }
    if (!state) {
      return fail("missing_state");
    }
    if (!cookieState) {
      return fail("missing_state_cookie", {
        callbackOrigin: request.nextUrl.origin,
      });
    }
    if (!safeCompare(state, cookieState)) {
      return fail("state_mismatch");
    }

    stage = "consume_state";
    const validState = await consumeOAuthState(state);
    if (!validState) {
      return fail("state_invalid_or_expired");
    }

    stage = "token_exchange";
    const oauth2Client = new google.auth.OAuth2(
      config.clientId,
      config.clientSecret,
      config.redirectUri
    );

    const { tokens } = await oauth2Client.getToken(code);

    stage = "token_validation";
    if (!tokens.id_token || !tokens.access_token) {
      return fail("authorization_failed", {
        hasIdToken: tokens.id_token ? "true" : "false",
        hasAccessToken: tokens.access_token ? "true" : "false",
        hasRefreshToken: tokens.refresh_token ? "true" : "false",
      });
    }

    stage = "scope_check";
    if (typeof tokens.scope === "string" && tokens.scope.trim().length > 0) {
      const grantedScopes = tokens.scope.split(/\s+/);
      if (!grantedScopes.includes(REQUIRED_SCOPE)) {
        return fail("missing_scope", {
          requiredScope: REQUIRED_SCOPE,
        });
      }
    } else if (process.env.NODE_ENV === "development") {
      console.warn("[oauth:callback] Google token response did not include scope string");
    }

    stage = "identity_verification";
    const identity = await verifyGoogleIdentity(tokens.id_token);

    stage = "account_upsert";
    const db = requireDb();

    const googleAccountId = await db.transaction(async (tx) => {
      // First, identify the Google account using Google's stable subject ID.
      const [existingAccount] = await tx
        .select({
          id: googleAccounts.id,
          userId: googleAccounts.userId,
          googleUserId: googleAccounts.googleUserId,
          refreshTokenEncrypted: googleAccounts.refreshTokenEncrypted,
        })
        .from(googleAccounts)
        .where(eq(googleAccounts.googleUserId, identity.googleUserId))
        .limit(1);

      // Existing Google identity: preserve its original user.
      if (existingAccount) {
        const [emailOwner] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              eq(users.email, identity.email),
              ne(users.id, existingAccount.userId)
            )
          )
          .limit(1);

        if (emailOwner) {
          throw new OAuthFlowError(
            "email_conflict",
            "Google email conflicts with another user"
          );
        }

        await tx
          .update(users)
          .set({
            email: identity.email,
            name: identity.name,
            imageUrl: identity.imageUrl,
            updatedAt: new Date(),
          })
          .where(eq(users.id, existingAccount.userId));

        const refreshTokenEncrypted = tokens.refresh_token
          ? encryptToken(tokens.refresh_token)
          : existingAccount.refreshTokenEncrypted;

        if (!refreshTokenEncrypted) {
          throw new OAuthFlowError(
            "refresh_token_missing",
            "Google refresh token is required"
          );
        }

        await tx
          .update(googleAccounts)
          .set({
            email: identity.email,
            accessTokenEncrypted: encryptToken(tokens.access_token!),
            refreshTokenEncrypted,
            tokenExpiresAt: tokens.expiry_date
              ? new Date(tokens.expiry_date)
              : null,
            updatedAt: new Date(),
          })
          .where(eq(googleAccounts.id, existingAccount.id));

        return existingAccount.id;
      }

      // New Google identity: find an existing user by verified email.
      let [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, identity.email))
        .limit(1);

      if (!user) {
        const [newUser] = await tx
          .insert(users)
          .values({
            email: identity.email,
            name: identity.name,
            imageUrl: identity.imageUrl,
          })
          .onConflictDoNothing({ target: users.email })
          .returning({ id: users.id });

        user = newUser;

        // Handle a concurrent user creation safely.
        if (!user) {
          [user] = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, identity.email))
            .limit(1);
        }
      }

      if (!user) {
        throw new OAuthFlowError(
          "user_resolution_failed",
          "Unable to resolve Google user"
        );
      }

      // Do not silently link a different Google identity to this user.
      const [linkedAccount] = await tx
        .select({ id: googleAccounts.id })
        .from(googleAccounts)
        .where(eq(googleAccounts.userId, user.id))
        .limit(1);

      if (linkedAccount) {
        throw new OAuthFlowError(
          "account_already_linked",
          "User already has another Google account"
        );
      }

      if (!tokens.refresh_token) {
        throw new OAuthFlowError(
          "refresh_token_missing",
          "Google refresh token is required"
        );
      }

      const [newAccount] = await tx
        .insert(googleAccounts)
        .values({
          userId: user.id,
          googleUserId: identity.googleUserId,
          email: identity.email,
          accessTokenEncrypted: encryptToken(tokens.access_token!),
          refreshTokenEncrypted: encryptToken(tokens.refresh_token),
          tokenExpiresAt: tokens.expiry_date
            ? new Date(tokens.expiry_date)
            : null,
        })
        .onConflictDoNothing({
          target: googleAccounts.googleUserId,
        })
        .returning({ id: googleAccounts.id });

      if (newAccount) {
        return newAccount.id;
      }

      // Handle a concurrent connection of the same Google identity.
      const [concurrentAccount] = await tx
        .select({
          id: googleAccounts.id,
          userId: googleAccounts.userId,
        })
        .from(googleAccounts)
        .where(eq(googleAccounts.googleUserId, identity.googleUserId))
        .limit(1);

      if (!concurrentAccount || concurrentAccount.userId !== user.id) {
        throw new OAuthFlowError(
          "account_ownership_conflict",
          "Google account ownership conflict"
        );
      }

      return concurrentAccount.id;
    });

    stage = "create_handoff";
    const handoffCode = await createOAuthHandoff(googleAccountId);

    if (isDevMode) {
      return renderDevSuccessHtml(handoffCode, isSecureCookie);
    }

    return redirectToApp({ code: handoffCode }, isSecureCookie);
  } catch (error) {
    const safeCode =
      error instanceof OAuthFlowError ? error.safeCode : "authorization_failed";

    return fail(safeCode, extractSanitizedError(error));
  }
}
