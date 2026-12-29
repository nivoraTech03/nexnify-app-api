import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { requireDb } from "@/src/db";
import { oauthHandoffs } from "@/src/db/schema/oauth-handoffs";
import { and, eq, gt, lt } from "drizzle-orm";

const HANDOFF_EXPIRY_SECONDS = 120;

function hashHandoffCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export async function createOAuthHandoff(
  googleAccountId: string
): Promise<string> {
  const db = requireDb();

  // Remove expired handoff codes
  await db
    .delete(oauthHandoffs)
    .where(lt(oauthHandoffs.expiresAt, new Date()));

  // Generate a cryptographically secure one-time code
  const code = randomBytes(32).toString("base64url");

  const expiresAt = new Date(
    Date.now() + HANDOFF_EXPIRY_SECONDS * 1000
  );

  await db.insert(oauthHandoffs).values({
    codeHash: hashHandoffCode(code),
    googleAccountId,
    expiresAt,
  });

  // Return raw code only once; never store it in the database
  return code;
}

export async function consumeOAuthHandoff(
  code: string
): Promise<string | null> {
  if (!code || code.length > 256) {
    return null;
  }

  const db = requireDb();

  const result = await db
    .delete(oauthHandoffs)
    .where(
      and(
        eq(oauthHandoffs.codeHash, hashHandoffCode(code)),
        gt(oauthHandoffs.expiresAt, new Date())
      )
    )
    .returning({
      googleAccountId: oauthHandoffs.googleAccountId,
    });

  return result[0]?.googleAccountId ?? null;
}