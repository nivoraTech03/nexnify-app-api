import { NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";

import { getGoogleOAuthConfig } from "@/src/lib/google";
import { createOAuthState } from "@/src/lib/security/oauth-state";

const OAUTH_STATE_COOKIE = "nexnify_google_oauth_state";
const DEV_MODE_COOKIE = "nexnify_oauth_dev_mode";
const COOKIE_PATH = "/api/v1/auth/google/callback";

const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/webmasters.readonly",
];

function getSanitizedErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.replace(/[\r\n]+/g, " ").slice(0, 160);
  }
  return "Unknown error";
}

export async function GET(request: NextRequest) {
  try {
    const config = getGoogleOAuthConfig();

    const redirectOrigin = new URL(config.redirectUri).origin;
    const isSecureCookie = config.redirectUri.startsWith("https://");

    if (process.env.NODE_ENV === "development") {
      console.info(
        `[oauth:start] ${JSON.stringify({
          requestOrigin: request.nextUrl.origin,
          host: request.headers.get("host"),
          redirectOrigin,
          mode: request.nextUrl.searchParams.get("mode") ?? null,
          isSecureCookie,
          cookiePath: COOKIE_PATH,
          cookieNames: request.cookies.getAll().map((c) => c.name),
          userAgent: (request.headers.get("user-agent") ?? "").slice(0, 48),
          secFetchSite: request.headers.get("sec-fetch-site"),
        })}`
      );
    }

    if (
      process.env.NODE_ENV === "development" &&
      request.nextUrl.origin !== redirectOrigin
    ) {
      console.warn(
        `[oauth:start] Origin mismatch: requestOrigin=${request.nextUrl.origin} redirectOrigin=${redirectOrigin}`
      );
    }

    const state = await createOAuthState();

    const oauth2Client = new google.auth.OAuth2(
      config.clientId,
      config.clientSecret,
      config.redirectUri
    );

    const authorizationUrl = oauth2Client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: GOOGLE_SCOPES,
      state,
      include_granted_scopes: true,
    });

    const response = NextResponse.redirect(authorizationUrl);

    response.cookies.set(OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      secure: isSecureCookie,
      sameSite: "lax",
      path: COOKIE_PATH,
      maxAge: 600,
    });


    const enableDevMode =
      process.env.NODE_ENV === "development" &&
      request.nextUrl.searchParams.get("mode") === "dev";

    if (enableDevMode) {
      response.cookies.set(DEV_MODE_COOKIE, "1", {
        httpOnly: true,
        secure: isSecureCookie,
        sameSite: "lax",
        path: COOKIE_PATH,
        maxAge: 600,
      });
    } else if (process.env.NODE_ENV === "development") {
      response.cookies.set(DEV_MODE_COOKIE, "", {
        httpOnly: true,
        secure: isSecureCookie,
        sameSite: "lax",
        path: COOKIE_PATH,
        maxAge: 0,
      });
    }

    return response;
  } catch (error) {
    console.error("[oauth:start] Failed to start Google authorization", {
      message: getSanitizedErrorMessage(error),
    });

    return NextResponse.json(
      {
        ok: false,
        message: "Unable to start Google authorization",
      },
      { status: 500 }
    );
  }
}
