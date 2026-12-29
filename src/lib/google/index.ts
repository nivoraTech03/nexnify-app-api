
import "server-only";

import { requireEnvironmentVariable } from "@/src/lib/security";

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export function getGoogleOAuthConfig(): GoogleOAuthConfig {
  return {
    clientId: requireEnvironmentVariable("GOOGLE_CLIENT_ID"),
    clientSecret: requireEnvironmentVariable("GOOGLE_CLIENT_SECRET"),
    redirectUri: requireEnvironmentVariable("GOOGLE_REDIRECT_URI"),
  };
}
