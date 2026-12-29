import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";

import { requireDb } from "@/src/db";
import { authSessions } from "@/src/db/schema/auth-sessions";

const SESSION_EXPIRY_DAYS = 30;

function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createAuthSession(
  googleAccountId: string
): Promise<string> {
  const db = requireDb();

  const token = randomBytes(32).toString("base64url");

  const expiresAt = new Date(
    Date.now() + SESSION_EXPIRY_DAYS * 24 * 60 * 60 * 1000
  );

  await db.insert(authSessions).values({
    googleAccountId,
    tokenHash: hashSessionToken(token),
    expiresAt,
  });

  return token;
}

export async function verifyAuthSession(
  token: string
): Promise<string | null> {
  if (!token || token.length > 256) {
    return null;
  }

  const db = requireDb();

  const [session] = await db
    .select({
      googleAccountId: authSessions.googleAccountId,
      id: authSessions.id,
    })
    .from(authSessions)
    .where(
      and(
        eq(authSessions.tokenHash, hashSessionToken(token)),
        gt(authSessions.expiresAt, new Date()),
        isNull(authSessions.revokedAt)
      )
    )
    .limit(1);

  if (!session) {
    return null;
  }

  await db
    .update(authSessions)
    .set({ lastUsedAt: new Date() })
    .where(eq(authSessions.id, session.id));

  return session.googleAccountId;
}

export async function revokeAuthSession(
  token: string
): Promise<boolean> {
  if (!token || token.length > 256) {
    return false;
  }

  const db = requireDb();

  const result = await db
    .update(authSessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(authSessions.tokenHash, hashSessionToken(token)),
        isNull(authSessions.revokedAt)
      )
    )
    .returning({ id: authSessions.id });

  return result.length === 1;
}