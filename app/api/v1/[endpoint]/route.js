import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    success: false,
    error: "Usa los scrapers de medios: /api/v1/dl/instagram, /api/v1/dl/facebook, /api/v1/dl/youtube, /api/v1/dl/tiktok, /api/v1/tiktok/profile, /api/v1/tiktok/search o /api/v1/sticker.",
  }, { status: 404 });
}
