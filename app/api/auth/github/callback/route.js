import { NextResponse } from "next/server";
import { appUrl, loginOrCreateOAuth } from "../../../../../lib/oauth";

export async function GET(request) {
  const base = appUrl(request);
  const code = new URL(request.url).searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL("/login?error=github", base));
  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: `${base}/api/auth/github/callback`,
      }),
    });
    const token = await tokenRes.json();
    if (!token.access_token) throw new Error("GitHub no devolvió acceso.");
    const headers = { Authorization: `Bearer ${token.access_token}`, Accept: "application/vnd.github+json", "User-Agent": "asta-apis" };
    const profileRes = await fetch("https://api.github.com/user", { headers });
    const profile = await profileRes.json();
    let email = profile.email;
    if (!email) {
      const emailsRes = await fetch("https://api.github.com/user/emails", { headers });
      const emails = await emailsRes.json();
      email = (Array.isArray(emails) ? emails.find((e) => e.primary)?.email : "") || "";
    }
    const session = await loginOrCreateOAuth({
      provider: "github",
      providerId: String(profile.id),
      email,
      username: profile.login,
    });
    const res = NextResponse.redirect(new URL("/dashboard", base));
    res.cookies.set(session.cookie.name, session.cookie.value, session.cookie.options);
    return res;
  } catch {
    return NextResponse.redirect(new URL("/login?error=oauth", base));
  }
}
