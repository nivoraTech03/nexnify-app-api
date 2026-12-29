import "server-only";

import { google } from "googleapis";

import { getGoogleOAuthConfig } from "./index";

export type GoogleIdentity = {
  googleUserId: string;
  email: string;
  name: string | null;
  imageUrl: string | null;
};

export async function verifyGoogleIdentity(
  idToken: string
): Promise<GoogleIdentity> {
  const { clientId } = getGoogleOAuthConfig();

  const oauth2Client = new google.auth.OAuth2(
    clientId
  );

  const ticket = await oauth2Client.verifyIdToken({
    idToken,
    audience: clientId,
  });

  const payload = ticket.getPayload();

  if (
    !payload ||
    !payload.sub ||
    !payload.email ||
    payload.email_verified !== true
  ) {
    throw new Error("Google identity verification failed");
  }

  return {
    googleUserId: payload.sub,
    email: payload.email,
    name: payload.name ?? null,
    imageUrl: payload.picture ?? null,
  };
}