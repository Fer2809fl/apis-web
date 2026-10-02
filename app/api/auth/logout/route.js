import { NextResponse } from "next/server";
import { clearCookie } from "../../../../lib/auth";

export async function POST() {
  const cookie = clearCookie();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(cookie.name, cookie.value, cookie.options);
  return res;
}
