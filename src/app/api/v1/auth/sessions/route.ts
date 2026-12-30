import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, gt, isNull } from "drizzle-orm";

import { requireDb } from "@/src/db";
import { authSessions } from "@/src/db/schema/auth-sessions";
import {
  authenticateAccount,
  jsonNoStore,
  logRouteError,
} from "@/src/lib/search-console/auth-and-site";

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const currentTokenHash = createHash("sha256")
      .update(auth.account.sessionToken)
      .digest("hex");

    const db = requireDb();

    const rows = await db
      .select({
        id: authSessions.id,
        tokenHash: authSessions.tokenHash,
        createdAt: authSessions.createdAt,
        lastUsedAt: authSessions.lastUsedAt,
        expiresAt: authSessions.expiresAt,
      })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.googleAccountId, auth.account.googleAccountId),
          isNull(authSessions.revokedAt),
          gt(authSessions.expiresAt, new Date())
        )
      )
      .orderBy(desc(authSessions.lastUsedAt), desc(authSessions.createdAt));

    const sessions = rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      expiresAt: row.expiresAt,
      isCurrent: row.tokenHash === currentTokenHash,
    }));

    return jsonNoStore({
      ok: true,
      data: {
        total: sessions.length,
        sessions,
      },
    });
  } catch (error) {
    logRouteError("auth:sessions", error);
    return NextResponse.json(
      { ok: false, message: "Unable to fetch active sessions" },
      { status: 500 }
    );
  }
}
