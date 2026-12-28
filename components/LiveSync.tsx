"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { useCompany } from "@/lib/company";

const BACKUP_MS = 60_000;

/**
 * Tells the open app when to reload chat data, by firing a "chat:sync" window
 * event. The chat page and the top-bar badge listen for it. Sources:
 *
 *  1. Live ping from the server the moment Twilio delivers a message.
 *  2. The push notification (the service worker forwards it to the open app).
 *  3. Coming back to the app, or back online. Phones cut the live connection
 *     in the background, so anything missed is picked up here.
 *  4. Backup check every minute, only while the app is on screen.
 */
export default function LiveSync() {
  const { active } = useCompany();
  const companyId = active?.companyId ?? null;

  useEffect(() => {
    if (!companyId) return;
    const supabase = createClient();
    let stopped = false;
    let connecting = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let pending: ReturnType<typeof setTimeout> | null = null;

    // Collapse bursts (ping + push + focus together) into one reload.
    const sync = () => {
      if (stopped || pending || document.visibilityState !== "visible") return;
      pending = setTimeout(() => {
        pending = null;
        window.dispatchEvent(new Event("chat:sync"));
      }, 200);
    };

    const connect = async () => {
      if (channel || connecting || stopped) return;
      connecting = true;
      try {
        const res = await fetch(
          `/api/company/live?companyId=${encodeURIComponent(companyId)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const { channel: name } = (await res.json()) as { channel?: string };
        if (!name || stopped) return;
        channel = supabase
          .channel(name)
          .on("broadcast", { event: "changed" }, sync)
          .subscribe((status) => {
            // Also runs after a reconnect: load whatever was missed meanwhile.
            if (status === "SUBSCRIBED") sync();
          });
      } catch {
        // Offline — retried on the next wake-up or backup check.
      } finally {
        connecting = false;
      }
    };

    const wake = () => {
      if (document.visibilityState !== "visible") return;
      connect();
      sync();
    };
    const onWorkerMessage = (e: MessageEvent) => {
      if (e.data?.type === "chat-changed") sync();
    };

    connect();
    const backup = setInterval(wake, BACKUP_MS);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);
    navigator.serviceWorker?.addEventListener("message", onWorkerMessage);

    return () => {
      stopped = true;
      if (pending) clearTimeout(pending);
      clearInterval(backup);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", wake);
      navigator.serviceWorker?.removeEventListener("message", onWorkerMessage);
      if (channel) supabase.removeChannel(channel);
    };
  }, [companyId]);

  return null;
}
