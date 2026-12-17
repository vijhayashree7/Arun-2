// POST /api/auth/set-password — create a password for a Google-only account,
// or change the existing password (requires the current one).
//
// Who can call this: only a signed-in user (session cookie or the
// Authorization: Bearer fallback). Accounts awaiting admin approval have no
// session, so they can never reach this endpoint. Google-only accounts
// (passwordSet=false, e.g. registered through Google sign-up) set their
// first password here; accounts that already have a password must verify
// the current one first — exactly like a normal password change.
//
// Security:
//   - Passwords are hashed with bcrypt (cost 12) via lib/password; hashes
//     never leave the server and are never returned by any response.
//   - The session is NOT invalidated by setting a password (the user is
//     already signed in); both sign-in methods work afterwards.
//   - The action is audit-logged ("Set password via profile settings" vs
//     "Changed password").

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { verifyPassword, hashPassword } from "@/lib/password";
import { recordAudit } from "@/lib/audit";

const MIN_PASSWORD_LENGTH = 8;

export async function POST(req: NextRequest) {
  const session = await getSession(req);
  if (!session) {
    return NextResponse.json(
      { error: "Sign in before setting a password." },
      { status: 401 },
    );
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body.newPassword !== "string" || body.newPassword.length < MIN_PASSWORD_LENGTH) {
    return NextResponse.json(
      { error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters long.` },
      { status: 400 },
    );
  }

  const user = await db.user.findUnique({ where: { id: session.id } });
  if (!user || !user.active) {
    return NextResponse.json({ error: "Account not available." }, { status: 403 });
  }

  if (user.passwordSet) {
    // Existing password → the user must prove they know it (normal
    // password change). Without this, a hijacked Google session could
    // silently add a password to the account.
    const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
    if (!current || !(await verifyPassword(current, user.passwordHash))) {
      return NextResponse.json(
        { error: "Current password is incorrect." },
        { status: 403 },
      );
    }
  }
  // passwordSet=false → first-time setup. The user authenticated through
  // Google seconds ago (that is the only way such an account gets a
  // session), so creating a password now is the intended flow.

  const passwordHash = await hashPassword(body.newPassword);
  await db.user.update({
    where: { id: user.id },
    data: { passwordHash, passwordSet: true },
  });

  await recordAudit({
    userId: user.id,
    userName: user.name,
    action: "UPDATE",
    entity: "User",
    entityId: user.id,
    details: user.passwordSet
      ? `User ${user.email} changed their password`
      : `User ${user.email} set an initial password (Google-only account) — password sign-in now enabled`,
  });

  return NextResponse.json({ ok: true, passwordSet: true });
}
