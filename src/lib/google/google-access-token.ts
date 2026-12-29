import "server-only";

import { eq } from "drizzle-orm";
import { google } from "googleapis";

import { requireDb } from "@/src/db";
import { googleAccounts } from "@/src/db/schema/google-accounts";

import { getGoogleOAuthConfig } from "./index";
import { decryptToken, encryptToken } from "@/src/lib/security/token-encryption";

export async function getGoogleAccessToken(
  googleAccountId: string
): Promise<string> {
  const db = requireDb();

  const [account] = await db
    .select()
    .from(googleAccounts)
    .where(eq(googleAccounts.id, googleAccountId))
    .limit(1);

  if (!account) {
    throw new Error("Google account not found");
  }

  const oauth2Client = new google.auth.OAuth2(
    getGoogleOAuthConfig().clientId,
    getGoogleOAuthConfig().clientSecret,
    getGoogleOAuthConfig().redirectUri
  );

  oauth2Client.setCredentials({
    access_token: decryptToken(account.accessTokenEncrypted),
    refresh_token: decryptToken(account.refreshTokenEncrypted),
    expiry_date: account.tokenExpiresAt?.getTime(),
  });

  const tokenResponse = await oauth2Client.getAccessToken();

  const accessToken = tokenResponse.token;

  if (!accessToken) {
    throw new Error("Unable to obtain Google access token");
  }

  const credentials = oauth2Client.credentials;

  const updates: {
    accessTokenEncrypted: string;
    tokenExpiresAt: Date | null;
    refreshTokenEncrypted?: string;
    updatedAt: Date;
  } = {
    accessTokenEncrypted: encryptToken(accessToken),
    tokenExpiresAt: credentials.expiry_date
      ? new Date(credentials.expiry_date)
      : null,
    updatedAt: new Date(),
  };

  if (credentials.refresh_token) {
    updates.refreshTokenEncrypted = encryptToken(
      credentials.refresh_token
    );
  }

  await db
    .update(googleAccounts)
    .set(updates)
    .where(eq(googleAccounts.id, googleAccountId));

  return accessToken;
}