import crypto from "crypto";

// SERVER ONLY. Live "chat changed" ping (same idea as the CRM).
//
// When a message is saved we broadcast an EMPTY ping on a per-company Supabase
// Realtime channel. Open apps hear it and re-fetch with the user's own login,
// so the ping never carries message content.
//
// The channel name is an HMAC of the company id, so it can't be guessed; the
// browser gets it from /api/company/live after a membership check.

export function liveChannelFor(companyId: string): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  const h = crypto
    .createHmac("sha256", secret)
    .update(`chat-live:${companyId}`)
    .digest("hex")
    .slice(0, 32);
  return `live-${h}`;
}

// Await this (serverless functions can freeze after responding). It never
// throws and gives up after 2 seconds, so it can't break the Twilio webhook.
export async function pingChatChanged(companyId: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  try {
    const res = await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      cache: "no-store",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [
          { topic: liveChannelFor(companyId), event: "changed", payload: {}, private: false },
        ],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) console.warn("live ping failed:", res.status);
  } catch (e) {
    console.warn("live ping error:", (e as Error)?.message);
  } finally {
    clearTimeout(timer);
  }
}
