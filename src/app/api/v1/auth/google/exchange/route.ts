import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { consumeOAuthHandoff } from "@/src/lib/security/oauth-handoff";
import { createAuthSession } from "@/src/lib/security/auth-session";

const exchangeSchema = z.object({
  code: z.string().min(32).max(256),
});

export async function POST(request: NextRequest) {
  try {
    const body: unknown = await request.json();

    const validation = exchangeSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          ok: false,
          message: "Invalid request",
        },
        { status: 400 }
      );
    }

    const googleAccountId = await consumeOAuthHandoff(
      validation.data.code
    );

    if (!googleAccountId) {
      return NextResponse.json(
        {
          ok: false,
          message: "Invalid or expired authorization code",
        },
        { status: 401 }
      );
    }

    const sessionToken = await createAuthSession(googleAccountId);

    return NextResponse.json(
      {
        ok: true,
        message: "Authentication successful",
        data: {
          sessionToken,
          tokenType: "Bearer",
          expiresIn: 30 * 24 * 60 * 60,
        },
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
      {
        ok: false,
        message: "Unable to complete authentication",
      },
      { status: 500 }
    );
  }
}