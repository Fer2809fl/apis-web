import { NextResponse } from "next/server";
import { appUrl, providers } from "../../../../../lib/oauth";

export async function GET(request) {
  if (!providers().google) {
    return NextResponse.redirect(new URL("/login?error=google", appUrl(request)));
  }
  const redirect = `${appUrl(request)}/api/auth/google/callback`;
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID);
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("prompt", "select_account");
  return NextResponse.redirect(url);
}
