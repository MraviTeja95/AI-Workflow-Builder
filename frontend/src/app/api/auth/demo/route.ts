import { NextResponse } from "next/server";

// Public demo is browser-only. Never return an account password or access token.
export async function POST() {
  return NextResponse.json(
    { error: "Use the browser-only Try Demo button. Shared-account demo access has been retired." },
    { status: 410, headers: { "Cache-Control": "no-store" } }
  );
}
