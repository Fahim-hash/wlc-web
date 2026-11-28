import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { verifyWhatsAppWebhookSignature } from "@/lib/whatsapp-cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();

  if (mode === "subscribe" && expected && token === expected && challenge) {
    return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return NextResponse.json({ message: "Webhook verification failed." }, { status: 403 });
}

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!verifyWhatsAppWebhookSignature(rawBody, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ message: "Invalid webhook signature." }, { status: 401 });
  }

  try {
    const payload = JSON.parse(rawBody);
    const db = getAdminDb();
    const statuses = (payload?.entry || [])
      .flatMap((entry: any) => entry?.changes || [])
      .flatMap((change: any) => change?.value?.statuses || []);

    for (const item of statuses) {
      const messageId = typeof item?.id === "string" ? item.id : "";
      const status = typeof item?.status === "string" ? item.status.toUpperCase() : "";
      if (!messageId || !["SENT", "DELIVERED", "READ", "FAILED"].includes(status)) continue;

      const matches = await db.collection("registered_members")
        .where("whatsappMessageId", "==", messageId)
        .limit(1)
        .get();
      const now = Date.now();
      const errors = Array.isArray(item.errors) ? item.errors : [];
      const errorText = errors.map((error: any) => String(error?.title || error?.message || error?.code || "Delivery failed")).join("; ").slice(0, 1000) || null;

      if (!matches.empty) {
        const memberUpdate: Record<string, unknown> = {
          whatsappStatus: status,
          whatsappUpdatedAt: now,
          whatsappLastError: status === "FAILED" ? errorText : null,
        };
        if (status === "DELIVERED") memberUpdate.whatsappDeliveredAt = now;
        if (status === "READ") memberUpdate.whatsappReadAt = now;
        await matches.docs[0].ref.set(memberUpdate, { merge: true });
      }

      await db.collection("whatsapp_message_logs").doc(messageId).set({
        status,
        updatedAt: now,
        ...(status === "FAILED" ? { error: errorText } : {}),
        recipientId: typeof item.recipient_id === "string" ? item.recipient_id : null,
      }, { merge: true });
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ message: "Invalid webhook payload." }, { status: 400 });
  }
}
