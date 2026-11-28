import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { isMemberAdminAuthenticated } from "@/lib/member-management";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ memberId: string }> }
) {
  if (!(await isMemberAdminAuthenticated())) return NextResponse.json({ message: "Unauthorized." }, { status: 401 });

  try {
    const body = await request.json().catch(() => ({}));
    const consent = body?.consent === true;
    const { memberId } = await context.params;
    const ref = getAdminDb().collection("registered_members").doc(memberId);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ message: "Member not found." }, { status: 404 });
    const member = snap.data()!;
    if (!member.phone) return NextResponse.json({ message: "A WhatsApp phone number is required." }, { status: 400 });

    const now = Date.now();
    await ref.set({
      whatsappOptIn: consent,
      whatsappOptInAt: consent ? now : null,
      whatsappOptInSource: consent ? "memberhub-admin-recorded" : "memberhub-admin-revoked",
      whatsappStatus: consent ? (member.whatsappStatus || "NOT_SENT") : "NOT_SENT",
      whatsappUpdatedAt: now,
    }, { merge: true });
    await getAdminDb().collection("audit_logs").add({
      action: consent ? "WHATSAPP_OPT_IN_RECORDED" : "WHATSAPP_OPT_IN_REVOKED",
      collection: "registered_members",
      recordId: memberId,
      actor: "memberhub-admin",
      createdAt: now,
    });
    return NextResponse.json({ success: true, whatsappOptIn: consent });
  } catch (error) {
    return NextResponse.json({ message: error instanceof Error ? error.message : "Unable to update WhatsApp consent." }, { status: 400 });
  }
}
