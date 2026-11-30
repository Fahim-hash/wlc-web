# WLC Member Management

The private Member Hub lives at:

- `/memberhub`

## Existing services

MemberHub uses the existing Firebase Admin / Firestore backend and admin session. Do not expose service credentials or API tokens through `NEXT_PUBLIC_*` variables.

Email sending uses the existing Resend primary + MailerSend fallback configuration:

- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL`
- `MAILERSEND_API_TOKEN` (optional fallback)
- `MAILERSEND_FROM_EMAIL` (optional fallback)

## WhatsApp Cloud API

MemberHub sends WhatsApp notifications through the official Meta WhatsApp Cloud API. It does not automate a personal WhatsApp account or use unofficial QR/session libraries. Meta may charge for delivered template messages according to recipient country and message category; check Meta's current pricing before enabling production sends.

Configure these environment variables in Vercel for the production project:

- `WHATSAPP_ACCESS_TOKEN` — Meta system-user/permanent access token with WhatsApp messaging permission.
- `WHATSAPP_PHONE_NUMBER_ID` — the sender phone-number ID from the WhatsApp API setup.
- `WHATSAPP_APP_SECRET` — Meta app secret, used to validate webhook signatures.
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN` — a private random string entered both here and in Meta webhook configuration.
- `WHATSAPP_TEMPLATE_NAME` — approved template name; defaults to `account_creation_confirmation_3`.
- `WHATSAPP_TEMPLATE_LANGUAGE` — approved template language code; defaults to `en_US`.
- `WHATSAPP_API_VERSION` — Graph API version; defaults to `v27.0`.

Never add these secrets to source control or use a `NEXT_PUBLIC_` prefix.

### Required Meta template

Use Meta's pre-approved Utility template `account_creation_confirmation_3` (English (US), language code `en_US`). Keep Meta's supplied wording and button label `Verify account`. Its body has two text parameters in this order:

1. Member name (the first `{{text}}`)
2. Member email address (the second `{{text}}`)

Configure its existing Call to Action / Visit Website button as Dynamic. Do not rewrite the pre-approved body or add custom text.
- URL type: Dynamic
- Website URL: `https://wlc.pro.bd/activate/{{1}}`
- Sample URL: `https://wlc.pro.bd/activate/WLC-ACT-2026-001`

The URL button's dynamic parameter is sent separately from the two body parameters. The API sends the member's name and email in the body, then sends the secure activation token as URL button parameter index `0`. The API extracts the secure token from the existing Member Portal activation URL and sends it as button URL parameter index `0`. The `/activate/[token]` route forwards to the existing `/member-portal/activate?token=...` page, preserving the existing 48-hour, one-time activation-token validation.

The template must be approved by Meta before it can be used for outbound template messages. If the template's final language selection in WhatsApp Manager is not English (US), set `WHATSAPP_TEMPLATE_LANGUAGE` to its exact Meta language code.

### Webhook setup

Set the Meta WhatsApp webhook callback URL to:

`https://wlc.pro.bd/api/webhooks/whatsapp`

Set the Verify Token to the exact value of `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, then subscribe to the `messages` webhook field. The endpoint verifies Meta's `X-Hub-Signature-256` using `WHATSAPP_APP_SECRET` and updates Firestore delivery states (Sent, Delivered, Read, Failed).

### Member consent and workflow

1. Registration remains offline; an admin adds the member in `/memberhub`.
2. Firestore creates the official Member ID in the private `registered_members` collection.
3. Admin records the member's explicit WhatsApp opt-in in the form. Do not enable this unless the member has agreed to receive WLC WhatsApp messages.
4. Choosing WhatsApp confirmation creates a secure 48-hour portal activation link and sends the approved template through Meta.
5. Manual resend is available from the member row when consent exists and the portal is not already active.
6. Meta webhook events update the member's WhatsApp status and the `whatsapp_message_logs` collection.

The API stores `whatsappOptIn`, `whatsappOptInAt`, `whatsappOptInSource`, `whatsappStatus`, `whatsappMessageId`, `whatsappSentAt`, `whatsappDeliveredAt`, `whatsappReadAt`, `whatsappUpdatedAt`, and `whatsappLastError`.

## Existing member registry

1. Registration stays offline.
2. Panel/admin enters the member into `/memberhub`.
3. Firestore transaction generates a WLC Member ID.
4. The record is stored privately in `registered_members`, separate from the public CMS `members` collection.
5. The confirmation email can be sent through the configured email providers.
6. WhatsApp delivery uses the official Cloud API and approved template, not a prefilled `wa.me` message.

## 500+ members / future batching

The current hub supports individual registration and sends. For large campaigns, add a queue-based sender with rate limiting and per-recipient retries rather than firing hundreds of API requests inside one Vercel request.
