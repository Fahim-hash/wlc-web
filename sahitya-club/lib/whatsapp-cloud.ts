import crypto from "node:crypto";
import { getAdminDb } from "@/lib/firebase-admin";

type WhatsAppMessageInput = {
  memberId: string;
  name: string;
  email: string;
  phone: string;
  activationUrl: string;
};

function normalizeWhatsAppPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("880")) return digits;
  if (digits.startsWith("0")) return "880" + digits.slice(1);
  if (digits.startsWith("1")) return "880" + digits;
  return digits;
}

function getActivationToken(activationUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(activationUrl);
  } catch {
    throw new Error("The generated member activation URL is invalid.");
  }
  const allowedHost = new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://wlc.pro.bd").host;
  if (parsed.host !== allowedHost || !parsed.pathname.endsWith("/member-portal/activate")) {
    throw new Error("The generated activation URL does not match the WLC Member Portal.");
  }
  const token = parsed.searchParams.get("token")?.trim();
  if (!token) throw new Error("The generated member activation URL has no token.");
  return token;
}

export async function sendMemberWhatsApp(input: WhatsAppMessageInput) {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || "v27.0";
  const templateName = process.env.WHATSAPP_TEMPLATE_NAME?.trim() || "account_creation_confirmation_3";
  const languageCode = process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || "en_US";
  const db = getAdminDb();
  const memberRef = db.collection("registered_members").doc(input.memberId);
  const now = Date.now();

  if (!accessToken || !phoneNumberId) {
    const reason = "WhatsApp Cloud API is not configured. Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Vercel.";
    await memberRef.set({ whatsappStatus: "FAILED", whatsappLastError: reason, whatsappUpdatedAt: now }, { merge: true });
    throw new Error(reason);
  }

  const to = normalizeWhatsAppPhone(input.phone);
  if (!/^\d{10,15}$/.test(to)) {
    const reason = "The member's WhatsApp number is invalid.";
    await memberRef.set({ whatsappStatus: "FAILED", whatsappLastError: reason, whatsappUpdatedAt: now }, { merge: true });
    throw new Error(reason);
  }

  let activationToken: string;
  try {
    activationToken = getActivationToken(input.activationUrl);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Activation token is invalid.";
    await memberRef.set({ whatsappStatus: "FAILED", whatsappLastError: reason, whatsappUpdatedAt: now }, { merge: true });
    throw error;
  }

  await memberRef.set({
    whatsappStatus: "PENDING",
    whatsappLastError: null,
    whatsappUpdatedAt: now,
  }, { merge: true });

  let response: Response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "template",
          template: {
            name: templateName,
            language: { code: languageCode },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: input.name },
                  { type: "text", text: input.email },
                ],
              },
              {
                type: "button",
                sub_type: "url",
                index: "0",
                parameters: [{ type: "text", text: activationToken }],
              },
            ],
          },
        }),
        cache: "no-store",
      }
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Network request failed.";
    await memberRef.set({
      whatsappStatus: "FAILED",
      whatsappLastError: reason.slice(0, 1000),
      whatsappUpdatedAt: Date.now(),
    }, { merge: true });
    throw new Error("WhatsApp API request failed: " + reason);
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = typeof body?.error?.message === "string"
      ? body.error.message
      : `Meta WhatsApp API returned HTTP ${response.status}.`;
    await memberRef.set({
      whatsappStatus: "FAILED",
      whatsappLastError: reason.slice(0, 1000),
      whatsappUpdatedAt: Date.now(),
    }, { merge: true });
    throw new Error(reason);
  }

  const messageId = typeof body?.messages?.[0]?.id === "string" ? body.messages[0].id : null;
  if (!messageId) {
    await memberRef.set({
      whatsappStatus: "FAILED",
      whatsappLastError: "Meta accepted the request without returning a message ID.",
      whatsappUpdatedAt: Date.now(),
    }, { merge: true });
    throw new Error("WhatsApp API did not return a message ID.");
  }

  const sentAt = Date.now();
  await memberRef.set({
    whatsappStatus: "SENT",
    whatsappMessageId: messageId,
    whatsappSentAt: sentAt,
    whatsappUpdatedAt: sentAt,
    whatsappLastError: null,
  }, { merge: true });
  await db.collection("whatsapp_message_logs").doc(messageId).set({
    memberId: input.memberId,
    to,
    messageId,
    status: "SENT",
    createdAt: sentAt,
    updatedAt: sentAt,
    provider: "meta-cloud-api",
  });

  return { messageId, status: "SENT" as const };
}

export function verifyWhatsAppWebhookSignature(rawBody: string, signature: string | null) {
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  if (!appSecret || !signature?.startsWith("sha256=")) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}
