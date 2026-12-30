import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { requireDb } from "@/src/db";
import { users } from "@/src/db/schema/users";
import { googleAccounts } from "@/src/db/schema/google-accounts";
import { verifyAuthSession } from "@/src/lib/security/auth-session";
import {
  extractBearerToken,
  logRouteError,
} from "@/src/lib/search-console/auth-and-site";

export async function GET(request: NextRequest) {
  try {
    const token = extractBearerToken(request);

    if (!token) {
      return NextResponse.json(
        { ok: false, message: "Authentication required" },
        { status: 401 }
      );
    }

    const googleAccountId = await verifyAuthSession(token);

    if (!googleAccountId) {
      return NextResponse.json(
        { ok: false, message: "Invalid or expired session" },
        { status: 401 }
      );
    }

    const db = requireDb();

    const [result] = await db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        imageUrl: users.imageUrl,
        googleAccountId: googleAccounts.id,
        googleEmail: googleAccounts.email,
      })
      .from(googleAccounts)
      .innerJoin(users, eq(googleAccounts.userId, users.id))
      .where(eq(googleAccounts.id, googleAccountId))
      .limit(1);

    if (!result) {
      return NextResponse.json(
        { ok: false, message: "Account not found" },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        data: result,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    logRouteError("auth:me", error);
    return NextResponse.json(
      { ok: false, message: "Unable to fetch user profile" },
      { status: 500 }
    );
  }
}