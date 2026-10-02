import { NextResponse } from "next/server";
import { providers } from "../../../../lib/oauth";
import { databaseReady, storageMode } from "../../../../lib/store";

export async function GET() {
  return NextResponse.json({ ok: true, providers: providers(), storage: storageMode(), ready: databaseReady() });
}
