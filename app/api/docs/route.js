import { NextResponse } from "next/server";
import { currentUser } from "../../../lib/auth";
import { ENDPOINTS } from "../../../lib/endpoints";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true, endpoints: ENDPOINTS });
}
