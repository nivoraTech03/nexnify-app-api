import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { requireDb } from "@/src/db";
import { googleAccounts } from "@/src/db/schema/google-accounts";
import { users } from "@/src/db/schema/users";
import { decryptToken } from "@/src/lib/security/token-encryption";
import {
  authenticateAccount,
  jsonNoStore,
  logRouteError,
} from "@/src/lib/search-console/auth-and-site";

async function revokeGoogleToken(token: string): Promise<boolean> {
  try {
    const body = new URLSearchParams({ token });
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await authenticateAccount(request);
    if (!auth.ok) return auth.response;

    const db = requireDb();

    const [accountRow] = await db
      .select({
        id: googleAccounts.id,
        userId: googleAccounts.userId,
        refreshTokenEncrypted: googleAccounts.refreshTokenEncrypted,
        accessTokenEncrypted: googleAccounts.accessTokenEncrypted,
      })
      .from(googleAccounts)
      .where(eq(googleAccounts.id, auth.account.googleAccountId))
      .limit(1);

    if (!accountRow) {
      return NextResponse.json(
        { ok: false, message: "Google account not found" },
        { status: 404 }
      );
    }

    let googleTokenRevoked = false;
    try {
      const refreshToken = decryptToken(accountRow.refreshTokenEncrypted);
      googleTokenRevoked = await revokeGoogleToken(refreshToken);
    } catch {
      googleTokenRevoked = false;
    }

    if (!googleTokenRevoked) {
      try {
        const accessToken = decryptToken(accountRow.accessTokenEncrypted);
        googleTokenRevoked = await revokeGoogleToken(accessToken);
      } catch {
        googleTokenRevoked = false;
      }
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(googleAccounts)
        .where(eq(googleAccounts.id, accountRow.id));

      const remaining = await tx
        .select({ id: googleAccounts.id })
        .from(googleAccounts)
        .where(eq(googleAccounts.userId, accountRow.userId))
        .limit(1);

      if (remaining.length === 0) {
        await tx.delete(users).where(eq(users.id, accountRow.userId));
      }
    });

    return jsonNoStore({
      ok: true,
      message: "Google account disconnected and stored data deleted",
      data: {
        googleTokenRevoked,
      },
    });
  } catch (error) {
    logRouteError("auth:disconnect", error);
    return NextResponse.json(
      { ok: false, message: "Unable to disconnect account" },
      { status: 500 }
    );
  }
}
