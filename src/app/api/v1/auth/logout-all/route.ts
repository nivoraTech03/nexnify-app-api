import { NextRequest, NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";

import { requireDb } from "@/src/db";
import { authSessions } from "@/src/db/schema/auth-sessions";
import {
  authenticateAccount,
  jsonNoStore,
  logRouteError,
} from "@/src/lib/search-console/auth-and-site";

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const db = requireDb();

    const revoked = await db
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(authSessions.googleAccountId, auth.account.googleAccountId),
          isNull(authSessions.revokedAt)
        )
      )
      .returning({ id: authSessions.id });

    return jsonNoStore({
      ok: true,
      message: "Logged out from all devices",
      data: {
        revokedCount: revoked.length,
      },
    });
  } catch (error) {
    logRouteError("auth:logout-all", error);
    return NextResponse.json(
      { ok: false, message: "Unable to logout from all devices" },
      { status: 500 }
    );
  }
}
