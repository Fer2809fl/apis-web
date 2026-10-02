import { NextResponse } from "next/server";
import { currentUser } from "../../../../lib/auth";
import { storageMode } from "../../../../lib/store";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, user: null }, { status: 401 });
  return NextResponse.json({ ok: true, user, storage: storageMode() });
}
