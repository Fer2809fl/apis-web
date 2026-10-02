import { NextResponse } from "next/server";
import { readKey } from "../../../lib/guard";

export async function GET(request) {
  const auth = await readKey(request);
  if (auth.error) {
    return NextResponse.json({ success: true, name: "Asta", private: true }, { status: 200 });
  }
  return NextResponse.json({ success: true, name: "Asta", private: true });
}
