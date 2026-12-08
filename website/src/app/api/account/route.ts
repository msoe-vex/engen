import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { headers } from "next/headers";

/**
 * Self-service Better Auth wipe (#48 P1).
 * Call after Core `DELETE /user/me` (memberships/profile cascade).
 * Only deletes the signed-in user — never an arbitrary uid.
 */
export async function DELETE() {
  const session = await auth.api.getSession({ headers: await headers() });
  const uid = session?.user?.id;
  if (!uid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const ctx = await auth.$context;
    await ctx.adapter.deleteMany({
      model: "account",
      where: [{ field: "userId", value: uid }],
    });
    await ctx.adapter.deleteMany({
      model: "session",
      where: [{ field: "userId", value: uid }],
    });
    await ctx.internalAdapter.deleteUser(uid);
    return NextResponse.json({ status: "deleted", uid });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to delete auth user";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
