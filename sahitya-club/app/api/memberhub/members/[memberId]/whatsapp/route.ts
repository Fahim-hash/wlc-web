import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { isMemberAdminAuthenticated } from "@/lib/member-management";
import { createActivationLink } from "@/lib/member-portal";
import { sendMemberWhatsApp } from "@/lib/whatsapp-cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ memberId: string }> }
) {
  if (!(await isMemberAdminAuthenticated())) {
    return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  }

  try {
    const { memberId } = await context.params;
    const memberRef = getAdminDb().collection("registered_members").doc(memberId);
    const snap = await memberRef.get();
    if (!snap.exists) return NextResponse.json({ message: "Member not found." }, { status: 404 });

    const member = snap.data()!;
    if (member.status !== "ACTIVE") {
      return NextResponse.json({ message: "Restore this membership before sending WhatsApp activation." }, { status: 400 });
    }
    if (!member.phone) {
      return NextResponse.json({ message: "This member has no WhatsApp phone number." }, { status: 400 });
    }
    if (!member.whatsappOptIn) {
      return NextResponse.json({ message: "WhatsApp consent has not been recorded for this member." }, { status: 403 });
    }
    if (!member.email) {
      return NextResponse.json({ message: "Add the member's email address before creating a portal activation link." }, { status: 400 });
    }
    if (member.portalStatus === "ACTIVE") {
      return NextResponse.json({ message: "This member has already activated their portal account." }, { status: 409 });
    }
    if (["PENDING", "SENT", "DELIVERED", "READ"].includes(String(member.whatsappStatus || ""))) {
      return NextResponse.json({ message: "A WhatsApp message is already in progress or has been accepted. Refresh the member record before retrying." }, { status: 409 });
    }

    const activation = await createActivationLink(memberId);
    const result = await sendMemberWhatsApp({
      memberId,
      name: String(member.name || ""),
      email: String(member.email || ""),
      phone: String(member.phone),
      activationUrl: activation.url,
    });

    return NextResponse.json({
      success: true,
      whatsappStatus: result.status,
      messageId: result.messageId,
      message: "WhatsApp activation template accepted by Meta. Delivery status will update from the webhook.",
      portalStatus: "PENDING",
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      message: error instanceof Error ? error.message : "Unable to send WhatsApp activation.",
    }, { status: 400 });
  }
}
