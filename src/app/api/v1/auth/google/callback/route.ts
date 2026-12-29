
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

const APP_CALLBACK_URI = "nexnifyanyalytics://oauth/callback";

function redirectToApp(params: {
  code?: string;
  error?: string;
}) {
  const url = new URL(APP_CALLBACK_URI);

  if (params.code) {
    url.searchParams.set("code", params.code);
  }

  if (params.error) {
    url.searchParams.set("error", params.error);
  }

  const response = NextResponse.redirect(url);

  response.cookies.set(STATE_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/v1/auth/google/callback",
    maxAge: 0,
  });

  return response;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;

    const code = searchParams.get("code");
    const state = searchParams.get("state");
    const cookieState = request.cookies.get(STATE_COOKIE)?.value;

    if (!code || !state || !cookieState || state !== cookieState) {
      return redirectToApp({ error: "authorization_failed" });
    }

    const validState = await consumeOAuthState(state);

    if (!validState) {
      return redirectToApp({ error: "authorization_failed" });
    }

    const config = getGoogleOAuthConfig();

    const oauth2Client = new google.auth.OAuth2(
      config.clientId,
      config.clientSecret,
      config.redirectUri
    );

    const { tokens } = await oauth2Client.getToken(code);

    if (!tokens.id_token || !tokens.access_token) {
      return redirectToApp({ error: "authorization_failed" });
    }

    const identity = await verifyGoogleIdentity(tokens.id_token);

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
          throw new Error("Google email conflicts with another user");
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
          throw new Error("Google refresh token is required");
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
        throw new Error("Unable to resolve Google user");
      }

      // Do not silently link a different Google identity to this user.
      const [linkedAccount] = await tx
        .select({ id: googleAccounts.id })
        .from(googleAccounts)
        .where(eq(googleAccounts.userId, user.id))
        .limit(1);

      if (linkedAccount) {
        throw new Error("User already has another Google account");
      }

      if (!tokens.refresh_token) {
        throw new Error("Google refresh token is required");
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
        throw new Error("Google account ownership conflict");
      }

      return concurrentAccount.id;
    });


    const handoffCode = await createOAuthHandoff(googleAccountId);

    return redirectToApp({ code: handoffCode });
  } catch {
    return redirectToApp({ error: "authorization_failed" });
  }
}
