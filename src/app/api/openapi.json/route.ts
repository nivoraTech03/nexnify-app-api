import { NextRequest, NextResponse } from "next/server";

export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json(
      { ok: false, message: "Not found" },
      { status: 404 }
    );
  }

  const { buildOpenApiDocument } = await import("@/src/lib/docs/api-spec");
  const spec = buildOpenApiDocument(request.nextUrl.origin);

  return NextResponse.json(spec, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
