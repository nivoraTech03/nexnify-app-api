
import { NextResponse } from "next/server";
import { google } from "googleapis";

import { getGoogleOAuthConfig } from "@/src/lib/google";
import { createOAuthState } from "@/src/lib/security/oauth-state";

const OAUTH_STATE_COOKIE = "nexnify_google_oauth_state";

const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/webmasters.readonly",
];

export async function GET() {
  try {
    const config = getGoogleOAuthConfig();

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
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/v1/auth/google/callback",
      maxAge: 600,
    });

    return response;
  } catch {
    return NextResponse.json(
      {
        ok: false,
        message: "Unable to start Google authorization",
      },
      { status: 500 }
    );
  }
}
