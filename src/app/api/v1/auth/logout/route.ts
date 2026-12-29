import { NextRequest, NextResponse } from "next/server";

import { revokeAuthSession } from "@/src/lib/security/auth-session";

export async function POST(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return NextResponse.json(
        { ok: false, message: "Authentication required" },
        { status: 401 }
      );
    }

    const token = authorization.slice(7).trim();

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
  } catch {
    return NextResponse.json(
      { ok: false, message: "Unable to logout" },
      { status: 500 }
    );
  }
}