import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSuperadmin } from "@/lib/superadmin";
import { sendSms } from "@/lib/twilio";
import { pingChatChanged } from "@/lib/realtime";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const { conversationId, body } = (await req.json()) as {
    conversationId?: string;
    body?: string;
  };
  if (!conversationId || !body?.trim()) {
    return NextResponse.json({ error: "Missing message." }, { status: 400 });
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

  let sid: string | null = null;
  let status = "sent";
  try {
    // WhatsApp goes out through the same Twilio Messages API, but From/To must
    // carry the "whatsapp:" prefix so it's delivered on WhatsApp, not SMS.
    const isWa = convo.channel === "whatsapp";
    const r = await sendSms({
      accountSid: company.twilio_account_sid,
      authToken: company.twilio_auth_token,
      from: isWa ? `whatsapp:${convo.our_number}` : convo.our_number,
      to: isWa ? `whatsapp:${convo.contact_number}` : convo.contact_number,
      body: body.trim(),
    });
    sid = r.sid;
    status = r.status;
  } catch (e) {
    status = "failed";
  }

  // Record the outgoing message (admin client — already authorized above).
  await admin.from("messages").insert({
    conversation_id: convo.id,
    company_id: convo.company_id,
    direction: "out",
    channel: convo.channel ?? "sms",
    body: body.trim(),
    status,
    twilio_sid: sid,
  });
  await pingChatChanged(convo.company_id); // update other open devices

  if (status === "failed") {
    return NextResponse.json({ error: "Twilio rejected the message." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, status, sid });
}
