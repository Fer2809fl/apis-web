import { NextResponse } from "next/server";
import { checkPassword, currentUser, hashPassword } from "../../../../lib/auth";
import { findUserById, updateUserPassword } from "../../../../lib/store";

export async function POST(request) {
  const session = await currentUser();
  if (!session) return NextResponse.json({ ok: false, error: "Inicia sesión." }, { status: 401 });
  const body = await request.json();
  const current = String(body.current || "");
  const next = String(body.next || "");
  const confirm = String(body.confirm || "");
  if (next.length < 8 || !/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) {
    return NextResponse.json({ ok: false, error: "La nueva contraseña necesita 8 caracteres, letras y números." }, { status: 400 });
  }
  if (next !== confirm) {
    return NextResponse.json({ ok: false, error: "La confirmación no coincide." }, { status: 400 });
  }
  const user = await findUserById(session.id);
  if (!user || !(await checkPassword(current, user.password_hash))) {
    return NextResponse.json({ ok: false, error: "La contraseña actual no es correcta." }, { status: 401 });
  }
  await updateUserPassword(user.id, await hashPassword(next));
  return NextResponse.json({ ok: true });
}