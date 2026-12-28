import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSuperadmin } from "@/lib/superadmin";
import { liveChannelFor } from "@/lib/realtime";

export const runtime = "nodejs";

// Returns the name of the company's live-ping channel, for active members only.
export async function GET(req: NextRequest) {
  const companyId = req.nextUrl.searchParams.get("companyId");
  if (!companyId) {
    return NextResponse.json({ error: "Missing companyId" }, { status: 400 });
  }

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const isSuper = Boolean(await getSuperadmin());
  if (!isSuper) {
    const { data: m } = await createAdminClient()
      .from("memberships")
      .select("id, disabled")
      .eq("user_id", user.id)
      .eq("company_id", companyId)
      .maybeSingle();
    if (!m || m.disabled) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  return NextResponse.json({ channel: liveChannelFor(companyId) });
}
