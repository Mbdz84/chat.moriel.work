import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSuperadmin } from "@/lib/superadmin";
import { sendSms } from "@/lib/twilio";
import { pingChatChanged } from "@/lib/realtime";
import { MAX_PHOTO_BYTES, savePhoto } from "@/lib/media";
import { MAX_PHOTOS } from "@/lib/photo";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const conversationId = String(form?.get("conversationId") ?? "");
  const text = String(form?.get("body") ?? "").trim();
  const photos = (form?.getAll("photos") ?? []).filter(
    (p): p is File => typeof p !== "string"
  );
  if (!conversationId || (!text && photos.length === 0)) {
    return NextResponse.json({ error: "Missing message." }, { status: 400 });
  }
  // The app always converts photos to small JPEGs before uploading.
  if (
    photos.length > MAX_PHOTOS ||
    photos.some((p) => p.type !== "image/jpeg" || p.size > MAX_PHOTO_BYTES)
  ) {
    return NextResponse.json({ error: "Those photos can't be sent." }, { status: 400 });
  }

  // Who is calling? (session from cookies)
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  // Load the conversation as the user — RLS guarantees they're a member.
  const { data: convo, error } = await supabase
    .from("conversations")
    .select("id, company_id, our_number, contact_number, channel")
    .eq("id", conversationId)
    .single();
  if (error || !convo) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  const admin = createAdminClient();

  // Only admins may send (platform super-admins are treated as admins).
  const { data: membership } = await admin
    .from("memberships")
    .select("role")
    .eq("user_id", user.id)
    .eq("company_id", convo.company_id)
    .single();
  const isSuper = Boolean(await getSuperadmin());
  if (membership?.role !== "admin" && !isSuper) {
    return NextResponse.json(
      { error: "You have view-only access." },
      { status: 403 }
    );
  }

  // Company's Twilio credentials.
  const { data: company } = await admin
    .from("companies")
    .select("twilio_account_sid, twilio_auth_token, disabled")
    .eq("id", convo.company_id)
    .single();
  if (company?.disabled) {
    return NextResponse.json({ error: "This company is disabled." }, { status: 403 });
  }
  if (!company?.twilio_account_sid || !company?.twilio_auth_token) {
    return NextResponse.json(
      { error: "Twilio is not configured for this company." },
      { status: 400 }
    );
  }

  // WhatsApp goes out through the same Twilio Messages API, but From/To must
  // carry the "whatsapp:" prefix so it's delivered on WhatsApp, not SMS.
  const isWa = convo.channel === "whatsapp";

  let saved: { ref: string; url: string }[] = [];
  try {
    saved = await Promise.all(
      photos.map(async (p) =>
        savePhoto(admin, convo.company_id, Buffer.from(await p.arrayBuffer()))
      )
    );
  } catch (e) {
    console.error("photo upload failed", e);
    return NextResponse.json(
      { error: "Could not upload the photo. Nothing was sent." },
      { status: 502 }
    );
  }

  // SMS carries all photos in one message. WhatsApp allows one per message, so
  // extra photos follow separately and the text goes with the first.
  const parts =
    isWa && saved.length > 1
      ? saved.map((p, i) => ({ text: i === 0 ? text : "", media: [p] }))
      : [{ text, media: saved }];

  let sentPhotos = 0;
  for (const part of parts) {
    let sid: string | null = null;
    let status = "sent";
    let reason = "";
    try {
      const r = await sendSms({
        accountSid: company.twilio_account_sid,
        authToken: company.twilio_auth_token,
        from: isWa ? `whatsapp:${convo.our_number}` : convo.our_number,
        to: isWa ? `whatsapp:${convo.contact_number}` : convo.contact_number,
        body: part.text,
        mediaUrls: part.media.map((p) => p.url),
      });
      sid = r.sid;
      status = r.status;
    } catch (e) {
      status = "failed";
      reason = e instanceof Error ? e.message : "";
    }

    // Record the outgoing message (admin client — already authorized above).
    await admin.from("messages").insert({
      conversation_id: convo.id,
      company_id: convo.company_id,
      direction: "out",
      channel: convo.channel ?? "sms",
      body: part.text,
      status,
      twilio_sid: sid,
      media_urls: part.media.length ? part.media.map((p) => p.ref) : null,
    });

    if (status === "failed") {
      await pingChatChanged(convo.company_id);
      return NextResponse.json(
        { error: `Twilio rejected the message${reason ? `: ${reason}` : "."}`, sentPhotos },
        { status: 502 }
      );
    }
    sentPhotos += part.media.length;
  }
  await pingChatChanged(convo.company_id); // update other open devices

  return NextResponse.json({ ok: true });
}
