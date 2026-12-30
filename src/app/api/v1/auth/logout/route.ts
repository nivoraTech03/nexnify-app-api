import { NextRequest, NextResponse } from "next/server";

import { revokeAuthSession } from "@/src/lib/security/auth-session";
import {
  extractBearerToken,
  logRouteError,
} from "@/src/lib/search-console/auth-and-site";

export async function POST(request: NextRequest) {
  try {
    const token = extractBearerToken(request);

    if (!token) {
      return NextResponse.json(
        { ok: false, message: "Authentication required" },
        { status: 401 }
      );
    }

    const revoked = await revokeAuthSession(token);

    if (!revoked) {
      return NextResponse.json(
        { ok: false, message: "Invalid or already revoked session" },
        { status: 401 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        message: "Logged out successfully",
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    logRouteError("auth:logout", error);
    return NextResponse.json(
      { ok: false, message: "Unable to logout" },
      { status: 500 }
    );
  }
}