import { NextResponse } from "next/server";
import { appUrl, loginOrCreateOAuth } from "../../../../../lib/oauth";

export async function GET(request) {
  const base = appUrl(request);
  const code = new URL(request.url).searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL("/login?error=google", base));
  try {
    const redirect = `${base}/api/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirect,
        grant_type: "authorization_code",
      }),
    });
    const token = await tokenRes.json();
    if (!token.access_token) throw new Error("Google no devolvió acceso.");
    const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const profile = await profileRes.json();
    const session = await loginOrCreateOAuth({
      provider: "google",
      providerId: String(profile.id),
      email: profile.email,
      username: profile.given_name || profile.name,
    });
    const res = NextResponse.redirect(new URL("/dashboard", base));
    res.cookies.set(session.cookie.name, session.cookie.value, session.cookie.options);
    return res;
  } catch {
    return NextResponse.redirect(new URL("/login?error=oauth", base));
  }
}
