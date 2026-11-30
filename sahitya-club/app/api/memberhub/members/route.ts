import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { buildMemberMessage, buildWhatsAppUrl, createRegisteredMember, isMemberAdminAuthenticated, updateEmailStatus, type MemberNotification, type RegisteredMember } from "@/lib/member-management";
import { createActivationLink, sendActivationEmail } from "@/lib/member-portal";
import { sendMemberWhatsApp } from "@/lib/whatsapp-cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isMemberAdminAuthenticated())) return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  const snapshot = await getAdminDb().collection("registered_members").orderBy("createdAt", "desc").limit(500).get();
  return NextResponse.json({
    members: snapshot.docs.map((doc) => {
      const data = doc.data() as RegisteredMember;
      return {
        ...data,
        id: doc.id,
        portalStatus: (data as any).portalStatus || "NOT_SETUP",
        username: (data as any).username || null,
        whatsappUrl: data.phone ? buildWhatsAppUrl(data.phone, buildMemberMessage(data)) : null,
        whatsappText: data.phone ? buildMemberMessage(data) : null,
      };
    }),
  });
}

export async function POST(request: Request) {
  if (!(await isMemberAdminAuthenticated())) return NextResponse.json({ message: "Unauthorized." }, { status: 401 });
  try {
    const body = await request.json();
    const notification: MemberNotification = ["none", "email", "whatsapp", "both"].includes(body?.notification) ? body.notification : "none";
    const whatsappOptIn = body?.whatsappOptIn === true;
    if ((notification === "whatsapp" || notification === "both") && !whatsappOptIn) {
      return NextResponse.json({ success: false, message: "Record the member's WhatsApp consent before selecting WhatsApp confirmation." }, { status: 400 });
    }

    const member = await createRegisteredMember({
      name: body?.name,
      email: body?.email,
      phone: body?.phone,
      batch: body?.batch,
      notes: body?.notes,
      actor: "memberhub",
    });

    if (whatsappOptIn) {
      await getAdminDb().collection("registered_members").doc(member.memberId).set({
        whatsappOptIn: true,
        whatsappOptInAt: Date.now(),
        whatsappOptInSource: "memberhub-admin-recorded",
      }, { merge: true });
    }

    let email: { status: "not_requested" | "sent" | "failed"; message?: string } = { status: "not_requested" };
    let whatsapp: { status: "not_requested" | "sent" | "failed"; message?: string; messageId?: string } = { status: "not_requested" };
    let activationUrl: string | null = null;
    let activationError: string | null = null;
    const needsActivation = notification === "email" || notification === "whatsapp" || notification === "both";

    if (needsActivation && member.email) {
      try {
        const activation = await createActivationLink(member.memberId);
        activationUrl = activation.url;

        if (notification === "email" || notification === "both") {
          try {
            const messageId = await sendActivationEmail({ name: member.name, email: member.email, memberId: member.memberId }, activation.url);
            await updateEmailStatus(member.memberId, "SENT", { emailSentAt: Date.now(), emailMessageId: messageId || null, lastEmailError: null });
            email = { status: "sent" };
          } catch (error) {
            const message = error instanceof Error ? error.message : "Email delivery failed.";
            await updateEmailStatus(member.memberId, "FAILED", { lastEmailError: message });
            email = { status: "failed", message };
          }
        }

        if (notification === "whatsapp" || notification === "both") {
          if (!member.phone) {
            whatsapp = { status: "failed", message: "A WhatsApp phone number is required." };
          } else {
            try {
              const result = await sendMemberWhatsApp({ memberId: member.memberId, name: member.name, email: member.email, phone: member.phone, activationUrl: activation.url });
              whatsapp = { status: "sent", messageId: result.messageId };
            } catch (error) {
              whatsapp = { status: "failed", message: error instanceof Error ? error.message : "WhatsApp delivery failed." };
            }
          }
        }
      } catch (error) {
        activationError = error instanceof Error ? error.message : "Activation link creation failed.";
        if (notification === "email" || notification === "both") email = { status: "failed", message: activationError };
        if (notification === "whatsapp" || notification === "both") whatsapp = { status: "failed", message: activationError };
      }
    } else if ((notification === "email" || notification === "both") && !member.email) {
      email = { status: "failed", message: "An email address is required to create a secure portal activation link." };
      if (notification === "both") whatsapp = { status: "failed", message: "An email address is required to create the secure portal activation link." };
    } else if (notification === "whatsapp" && !member.email) {
      whatsapp = { status: "failed", message: "An email address is required to create the secure portal activation link." };
    }

    const whatsappText = member.phone ? buildMemberMessage(member, activationUrl) : null;
    const latest = await getAdminDb().collection("registered_members").doc(member.memberId).get();
    const latestData = latest.data() || {};
    return NextResponse.json({
      success: true,
      member: {
        ...member,
        ...latestData,
        portalStatus: activationUrl ? "PENDING" : "NOT_SETUP",
        whatsappUrl: member.phone && whatsappText ? buildWhatsAppUrl(member.phone, whatsappText) : null,
        whatsappText,
        activationError,
      },
      email,
      whatsapp,
    }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Unable to add member." }, { status: 400 });
  }
}
