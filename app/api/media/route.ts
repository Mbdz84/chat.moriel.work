import { type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isStoredPhoto, openStoredPhoto } from "@/lib/media";

export const runtime = "nodejs";

// GET /api/media?m=<messageId>&i=<index>[&dl=1]   (dl=1 downloads the file)
// Streams a photo: received ones from Twilio, sent ones from our own storage. Access is gated by RLS: the message is read as
// the logged-in user, so only members (or super-admins) of its company can see
// it. Twilio credentials are used server-side to fetch the file.
// Types a browser may show in a tab. The type is chosen by whoever sent the
// message, so anything else (HTML, SVG...) is only ever downloaded: opened in a
// tab, it could run code on this site as the logged-in user.
const VIEWABLE = /^(image\/(jpeg|png|gif|webp|avif|bmp|heic|heif)|video\/[\w.+-]+|audio\/[\w.+-]+)$/;
const EXTENSIONS: Record<string, string> = {
  jpeg: "jpg", quicktime: "mov", "3gpp": "3gp", mpeg: "mp3", plain: "txt", "x-vcard": "vcf",
};

export async function GET(req: NextRequest) {
  const messageId = req.nextUrl.searchParams.get("m");
  const index = parseInt(req.nextUrl.searchParams.get("i") || "0", 10) || 0;
  if (!messageId) return new Response("Bad request", { status: 400 });

  const supabase = createClient();
  const { data: msg } = await supabase
    .from("messages")
    .select("company_id, media_urls")
    .eq("id", messageId)
    .single();

  const urls = (msg?.media_urls as string[] | null) ?? null;
  if (!msg || !urls || !urls[index]) return new Response("Not found", { status: 404 });

  const admin = createAdminClient();
  let buf: ArrayBuffer;
  let rawType: string | null;

  if (isStoredPhoto(urls[index])) {
    const file = await openStoredPhoto(admin, msg.company_id, urls[index]);
    if (!file) return new Response("Media unavailable", { status: 404 });
    buf = await file.arrayBuffer();
    rawType = file.type;
  } else {
    const { data: company } = await admin
      .from("companies")
      .select("twilio_account_sid, twilio_auth_token")
      .eq("id", msg.company_id)
      .single();
    if (!company?.twilio_account_sid || !company?.twilio_auth_token) {
      return new Response("Media unavailable", { status: 404 });
    }

    const authHeader =
      "Basic " +
      Buffer.from(`${company.twilio_account_sid}:${company.twilio_auth_token}`).toString("base64");
    const res = await fetch(urls[index], { headers: { Authorization: authHeader } });
    if (!res.ok) return new Response("Media unavailable", { status: 502 });
    buf = await res.arrayBuffer();
    rawType = res.headers.get("content-type");
  }

  const type = (rawType || "application/octet-stream")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const sub = type.split("/")[1] ?? "";
  const ext = EXTENSIONS[sub] ?? (/^[a-z0-9]{2,5}$/.test(sub) ? sub : "bin");
  const name = `chat-${messageId.replace(/[^\w-]/g, "").slice(0, 8)}-${index + 1}.${ext}`;
  const download = req.nextUrl.searchParams.get("dl") === "1" || !VIEWABLE.test(type);

  return new Response(buf, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
