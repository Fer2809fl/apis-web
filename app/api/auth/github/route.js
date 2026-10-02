import { NextResponse } from "next/server";
import { appUrl, providers } from "../../../../../lib/oauth";

export async function GET(request) {
  if (!providers().github) {
    return NextResponse.redirect(new URL("/login?error=github", appUrl(request)));
  }
  const redirect = `${appUrl(request)}/api/auth/github/callback`;
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", process.env.GITHUB_CLIENT_ID);
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("scope", "read:user user:email");
  return NextResponse.redirect(url);
}
