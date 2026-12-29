
import { NextResponse } from "next/server";
import { requireDb } from "@/src/db";
import { sql } from "drizzle-orm";

export async function GET() {
  try {
    const db = requireDb();

    await db.execute(sql`SELECT 1`);

    return NextResponse.json({
      ok: true,
      service: "nexnify-analytics-api",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        service: "nexnify-analytics-api",
        database: "disconnected",
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
