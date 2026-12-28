import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { validateTwilioSignature } from "@/lib/twilio";
import { normalizeNumber, formatNumber } from "@/lib/format";
import { sendPushToUsers } from "@/lib/webpush";
import { pingChatChanged } from "@/lib/realtime";

export const runtime = "nodejs";

// Empty TwiML — tells Twilio we handled it, no auto-reply.
const TWIML_OK = new NextResponse("<Response></Response>", {
  status: 200,
  headers: { "Content-Type": "text/xml" },
});

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => {
    params[k] = String(v);
  });

  // WhatsApp messages arrive on the same webhook as SMS, but Twilio prefixes
  // the numbers with "whatsapp:". Detect the channel, then strip the prefix so
  // our_number/contact_number stay plain numbers (the reply route re-adds it).
  const channel: "sms" | "whatsapp" = params.From?.startsWith("whatsapp:")
    ? "whatsapp"
    : "sms";
  const from = (params.From ?? "").replace(/^whatsapp:/, "");
  const to = (params.To ?? "").replace(/^whatsapp:/, "");
  const body = params.Body ?? "";
  const sid = params.MessageSid ?? params.SmsMessageSid ?? null;
  if (!from || !to) return new NextResponse("bad request", { status: 400 });

  // MMS media (pictures, etc.)
  const numMedia = parseInt(params.NumMedia ?? "0", 10) || 0;
  const mediaUrls: string[] = [];
  for (let i = 0; i < numMedia; i++) {
    const u = params[`MediaUrl${i}`];
    if (u) mediaUrls.push(u);
  }

  const admin = createAdminClient();

  // Which company owns the number that was texted?
  const { data: numbers } = await admin.from("numbers").select("company_id, phone_number");
  const match = (numbers ?? []).find(
    (n: { company_id: string; phone_number: string }) =>
      normalizeNumber(n.phone_number) === normalizeNumber(to)
  );
  // Unknown number: acknowledge so Twilio doesn't retry, but store nothing.
  if (!match) return TWIML_OK;
  const companyId = match.company_id;

  // Verify the request signature using this company's Twilio auth token.
  const { data: company } = await admin
    .from("companies")
    .select("twilio_auth_token, disabled")
    .eq("id", companyId)
    .single();
  // Disabled company: acknowledge but store nothing.
  if (company?.disabled) return TWIML_OK;
  const token = company?.twilio_auth_token as string | undefined;
  const skip = process.env.TWILIO_SKIP_VALIDATION === "1";
  if (token && !skip) {
    const host = req.headers.get("host");
    const url = `https://${host}/api/twilio/inbound`;
    const signature = req.headers.get("x-twilio-signature") ?? "";
    if (!validateTwilioSignature(token, signature, url, params)) {
      return new NextResponse("forbidden", { status: 403 });
    }
  }

  // Find or create the conversation, then append the inbound message.
  const { data: convo } = await admin
    .from("conversations")
    .upsert(
      { company_id: companyId, our_number: to, contact_number: from, channel },
      { onConflict: "company_id,our_number,contact_number,channel" }
    )
    .select("id, muted")
    .single();

  if (convo) {
    await admin.from("messages").insert({
      conversation_id: convo.id,
      company_id: companyId,
      direction: "in",
      channel,
      body,
      status: "received",
      twilio_sid: sid,
      media_urls: mediaUrls.length ? mediaUrls : null,
    });

    // Tell open apps right away, before the slower notification work below.
    await pingChatChanged(companyId);

    // Notify company members (unless the conversation is muted).
    if (!convo.muted) {
      try {
        // Prefer the saved Caller ID name for the notification title.
        const { data: caller } = await admin
          .from("caller_id")
          .select("number, name")
          .eq("company_id", companyId);
        const nameHit = (caller ?? []).find(
          (c: { number: string; name: string }) =>
            normalizeNumber(c.number) === normalizeNumber(from)
        );
        const title = nameHit?.name || formatNumber(from);

        const { data: members } = await admin
          .from("memberships")
          .select("user_id")
          .eq("company_id", companyId);
        const ids = new Set(
          (members ?? []).map((m: { user_id: string }) => m.user_id as string)
        );
        // Also notify platform super-admins (who aren't members).
        try {
          const { data: supers } = await admin.rpc("platform_admin_user_ids");
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (supers as any[] | null)?.forEach((r) =>
            ids.add(typeof r === "string" ? r : (r?.platform_admin_user_ids ?? r))
          );
        } catch {}

        const preview = body || (mediaUrls.length ? "📷 Photo" : "New message");
        await sendPushToUsers(admin, Array.from(ids), {
          title,
          body: preview,
          url: "/chat",
          tag: convo.id,
        });
      } catch {
        // never fail the webhook because of a push error
      }
    }
  }

  return TWIML_OK;
}
