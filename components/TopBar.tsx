"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import ThemeToggle from "./ThemeToggle";
import FontSizeControl from "./FontSizeControl";
import CompanySwitcher from "./CompanySwitcher";
import { createClient } from "@/lib/supabase/client";
import { useCompany } from "@/lib/company";
import { APP_VERSION } from "@/lib/version";

type Tab = {
  href: string;
  label: string;
  icon: React.ReactNode;
};

const ADMIN_TAB: Tab = {
  href: "/admin",
  label: "Admin",
  icon: (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2 4 6v6c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-4Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  ),
};

// Add future features here — the bar grows automatically.
const TABS: Tab[] = [
  {
    href: "/chat",
    label: "Chat",
    icon: (
      <span className="flex items-center gap-1">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
        </svg>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="#25D366" aria-hidden="true">
          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.885-9.885 9.885M20.52 3.449C18.24 1.245 15.24 0 12.045 0 5.463 0 .104 5.334.101 11.892c0 2.096.549 4.14 1.595 5.945L0 24l6.335-1.652a12.062 12.062 0 005.71 1.447h.006c6.585 0 11.946-5.336 11.949-11.896C24 8.552 22.746 5.55 20.52 3.449" />
        </svg>
      </span>
    ),
  },
  {
    href: "/settings",
    label: "Settings",
    icon: (
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </svg>
    ),
  },
];

export default function TopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const [isSuperadmin, setIsSuperadmin] = useState(false);
  const { active } = useCompany();
  const companyId = active?.companyId ?? null;
  const [unread, setUnread] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [username, setUsername] = useState<string | null>(null);

  // Current signed-in user's email (always available).
  useEffect(() => {
    createClient()
      .auth.getUser()
      .then(({ data }) => setUserEmail(data.user?.email ?? ""))
      .catch(() => {});
  }, []);

  // Per-company username (if the membership has one) for the active company.
  useEffect(() => {
    if (!companyId) {
      setUsername(null);
      return;
    }
    const s = createClient();
    (async () => {
      const {
        data: { user },
      } = await s.auth.getUser();
      if (!user) return;
      const { data } = await s
        .from("memberships")
        .select("username")
        .eq("user_id", user.id)
        .eq("company_id", companyId)
        .maybeSingle();
      setUsername(((data?.username as string | null) ?? null) || null);
    })();
  }, [companyId]);

  const displayName = username || userEmail || "";
  const initial = (displayName.trim()[0] || "?").toUpperCase();

  // Close the mobile drawer whenever the route changes.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Lock background scroll while the mobile drawer is open.
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [menuOpen]);

  useEffect(() => {
    fetch("/api/admin/context")
      .then((r) => r.json())
      .then((d: { isSuperadmin?: boolean }) => setIsSuperadmin(Boolean(d.isSuperadmin)))
      .catch(() => {});
  }, []);

  // Live unread count (inbox conversations) for the Chat tab badge.
  useEffect(() => {
    if (!companyId) {
      setUnread(0);
      return;
    }
    const s = createClient();
    const load = async () => {
      const { count, error } = await s
        .from("conversations")
        .select("id", { count: "exact", head: true })
        .eq("company_id", companyId)
        .eq("status", "inbox")
        .gt("unread", 0);
      if (!error) setUnread(count ?? 0); // keep the last count if offline
    };
    load();
    // Recount instantly when the chat view marks something read/unread in this
    // same tab (realtime alone can lag or miss the conversations update).
    const onLocal = () => load();
    window.addEventListener("chat:unread", onLocal);
    window.addEventListener("chat:sync", onLocal);
    const ch = s
      .channel(`unread-${companyId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations", filter: `company_id=eq.${companyId}` },
        () => load()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages", filter: `company_id=eq.${companyId}` },
        () => load()
      )
      .subscribe();
    return () => {
      window.removeEventListener("chat:unread", onLocal);
      window.removeEventListener("chat:sync", onLocal);
      s.removeChannel(ch);
    };
  }, [companyId]);

  const tabs = isSuperadmin ? [...TABS, ADMIN_TAB] : TABS;

  const signOut = async () => {
    await createClient().auth.signOut();
    router.push("/");
    router.refresh();
  };

  const signOutIcon = (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </svg>
  );

  const logo = (
    <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shadow-soft shrink-0">
      <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
        <path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8l-4 4V5a1 1 0 0 1 1-1Z" />
      </svg>
    </span>
  );

  const avatar = (
    <span className="w-7 h-7 rounded-full bg-brand-100 text-brand-700 dark:bg-brand-600/25 dark:text-brand-300 text-xs font-semibold flex items-center justify-center shrink-0">
      {initial}
    </span>
  );

  return (
    <>
      {/* ===== Desktop top bar (md and up) ===== */}
      <header className="relative z-30 h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 sm:px-4 hidden md:flex items-center gap-1.5 sm:gap-4">
        {/* Logo */}
        <Link href="/chat" className="flex items-center gap-2 shrink-0">
          {logo}
          <span className="font-semibold tracking-tight hidden sm:block">
            Chat Console
          </span>
        </Link>

        {/* Company switcher */}
        <div className="min-w-0 pl-0.5 sm:pl-2 sm:border-l border-slate-200 dark:border-slate-800">
          <CompanySwitcher />
        </div>

        {/* Tabs */}
        <nav className="flex items-center gap-0.5 sm:gap-1 ml-0.5 sm:ml-2 shrink-0">
          {tabs.map((t) => {
            const active = pathname === t.href || pathname.startsWith(t.href + "/");
            return (
              <Link
                key={t.href}
                href={t.href}
                title={t.label}
                className={`relative flex items-center gap-2 px-2 sm:px-3 h-9 rounded-lg text-sm font-medium transition-colors ${
                  active
                    ? "bg-brand-50 text-brand-700 dark:bg-brand-600/15 dark:text-brand-300"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                }`}
              >
                <span className="relative">
                  {t.icon}
                  {t.href === "/chat" && unread > 0 && (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold flex items-center justify-center">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </span>
                {t.href !== "/chat" && (
                  <span className="hidden sm:block">{t.label}</span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Right controls */}
        <div className="ml-auto shrink-0 flex items-center gap-0.5 sm:gap-2">
          <div className="hidden sm:block">
            <FontSizeControl />
          </div>
          <ThemeToggle />
          {displayName && (
            <div
              className="flex items-center gap-2 pl-1 shrink-0 text-slate-600 dark:text-slate-300"
              title={displayName}
            >
              {avatar}
              <span className="text-sm font-medium whitespace-nowrap">{displayName}</span>
            </div>
          )}
          <button
            onClick={signOut}
            className="flex items-center gap-2 px-2 sm:px-3 h-9 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
            title="Sign out"
          >
            {signOutIcon}
            <span className="hidden sm:block">Sign out</span>
          </button>
        </div>
      </header>

      {/* ===== Mobile slim bar (below md) ===== */}
      <header className="relative z-30 h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 flex md:hidden items-center gap-2">
        <button
          onClick={() => setMenuOpen(true)}
          className="relative w-10 h-10 rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white active:scale-90 transition-transform"
          title="Menu"
          aria-label="Open menu"
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 6h18M3 12h18M3 18h18" />
          </svg>
          {unread > 0 && (
            <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold flex items-center justify-center">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
        <Link
          href="/chat"
          onClick={() => {
            // Already on /chat with a conversation open? The route won't change,
            // so tell the chat page to pop back to the contact list.
            try {
              window.dispatchEvent(new Event("chat:home"));
            } catch {}
          }}
          className="flex items-center gap-2 min-w-0"
        >
          <span className="font-semibold tracking-tight truncate">Chat Console</span>
        </Link>
        <div className="ml-auto shrink-0">
          <ThemeToggle />
        </div>
      </header>

      {/* ===== Mobile slide-out drawer (below md) ===== */}
      <div className={`md:hidden ${menuOpen ? "" : "pointer-events-none"}`}>
        {/* Backdrop */}
        <div
          onClick={() => setMenuOpen(false)}
          className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 ${
            menuOpen ? "opacity-100" : "opacity-0"
          }`}
        />
        {/* Panel */}
        <aside
          className={`fixed left-0 top-0 z-50 h-full w-72 max-w-[82%] bg-white dark:bg-slate-900 shadow-xl flex flex-col transition-transform duration-300 ease-out ${
            menuOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          {/* Drawer header */}
          <div className="h-14 shrink-0 px-3 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
            <Link
              href="/chat"
              onClick={() => {
                setMenuOpen(false);
                try {
                  window.dispatchEvent(new Event("chat:home"));
                } catch {}
              }}
              className="flex items-center gap-2 min-w-0"
            >
              {logo}
              <span className="font-semibold tracking-tight truncate">Chat Console</span>
            </Link>
            <button
              onClick={() => setMenuOpen(false)}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white active:scale-90 transition-transform"
              aria-label="Close menu"
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Company switcher */}
          <div className="px-3 py-3 border-b border-slate-200 dark:border-slate-800">
            <CompanySwitcher />
          </div>

          {/* Nav */}
          <nav className="flex-1 min-h-0 overflow-y-auto px-2 py-3 flex flex-col gap-1">
            {tabs.map((t) => {
              const active = pathname === t.href || pathname.startsWith(t.href + "/");
              return (
                <Link
                  key={t.href}
                  href={t.href}
                  onClick={() => setMenuOpen(false)}
                  className={`relative flex items-center gap-3 px-3 h-11 rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? "bg-brand-50 text-brand-700 dark:bg-brand-600/15 dark:text-brand-300"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  }`}
                >
                  <span className="shrink-0">{t.icon}</span>
                  <span>{t.label}</span>
                  {t.href === "/chat" && unread > 0 && (
                    <span className="ml-auto min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold flex items-center justify-center">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Footer controls */}
          <div className="shrink-0 border-t border-slate-200 dark:border-slate-800 px-3 py-3 flex flex-col gap-2">
            {displayName && (
              <div className="flex items-center gap-2 px-1 pb-1 min-w-0" title={displayName}>
                {avatar}
                <span className="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">
                  {displayName}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-medium text-slate-400">Text size</span>
              <FontSizeControl />
            </div>
            <button
              onClick={signOut}
              className="flex items-center gap-3 px-3 h-11 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
            >
              {signOutIcon}
              <span>Sign out</span>
            </button>
            <p className="text-center text-xs text-slate-400">Version {APP_VERSION}</p>
          </div>
        </aside>
      </div>
    </>
  );
}
