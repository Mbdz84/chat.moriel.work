"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  timeShort,
  listStamp,
  dayLabel,
  formatNumber,
  normalizeNumber,
} from "@/lib/format";
import { useCallerId } from "@/lib/callerId";
import { useCompany } from "@/lib/company";
import {
  fetchConversations,
  fetchNumbers,
  fetchMessages,
  patchConversation,
  deleteConversation,
  sendMessage,
  type DbConversation,
  type DbMessage,
  type ConvoStatus,
} from "@/lib/db";
import { createClient } from "@/lib/supabase/client";
import { MAX_PHOTOS, preparePhoto } from "@/lib/photo";
import EmojiPicker from "@/components/EmojiPicker";

type DisplayMode = "name" | "number";
type DraftPhoto = { id: number; blob: Blob; url: string };

const AVATAR_COLORS = [
  "#6366f1", "#ef4444", "#f59e0b", "#10b981", "#8b5cf6",
  "#0ea5e9", "#ec4899", "#14b8a6", "#f97316", "#84cc16",
];
function colorFor(num: string): string {
  let h = 0;
  for (const ch of num) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

const TABS: { key: ConvoStatus; label: string; icon: React.ReactNode }[] = [
  {
    key: "inbox",
    label: "Inbox",
    icon: (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 12h-6l-2 3h-4l-2-3H2" />
        <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z" />
      </svg>
    ),
  },
  {
    key: "blocked",
    label: "Blocked",
    icon: (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="10" />
        <path d="m4.9 4.9 14.2 14.2" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    key: "archived",
    label: "Archive",
    icon: (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="4" rx="1" />
        <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
      </svg>
    ),
  },
];

export default function ChatPage() {
  const { nameFor } = useCallerId();
  const { active: activeCompany, loading: companyLoading } = useCompany();
  const companyId = activeCompany?.companyId ?? null;

  const [conversations, setConversations] = useState<DbConversation[]>([]);
  const [numberLabels, setNumberLabels] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<DbMessage[]>([]);
  const [tab, setTab] = useState<ConvoStatus>("inbox");
  const [activeId, setActiveId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [addingPhotos, setAddingPhotos] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [mobilePane, setMobilePane] = useState<"list" | "chat">("list");
  const [listWidth, setListWidth] = useState(360);
  const [isDesktop, setIsDesktop] = useState(false);
  const [convoModes, setConvoModes] = useState<Record<string, DisplayMode>>({});
  const [refreshing, setRefreshing] = useState(false);
  const draggingRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const composerBoxRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef(0); // where the next emoji goes in the reply
  const photoIdRef = useRef(0);
  const activeIdRef = useRef("");
  const pushedRef = useRef(false);
  activeIdRef.current = activeId;
  // The conversation the user actually opened. The list auto-selects its first
  // row, which must not count as "read".
  const openedIdRef = useRef("");
  const threadShownRef = useRef(false);
  threadShownRef.current = isDesktop || mobilePane === "chat";
  const listSeqRef = useRef(0);
  const stickRef = useRef(true); // following the newest message?

  const active = conversations.find((c) => c.id === activeId) ?? null;
  const compactPad = isDesktop && listWidth < 320;

  // ----- display mode helpers (per conversation, persisted by number) -----
  function modeFor(c: DbConversation): DisplayMode {
    const explicit = convoModes[normalizeNumber(c.contact_number)];
    if (explicit) return explicit;
    return nameFor(c.contact_number) ? "name" : "number";
  }
  function setMode(c: DbConversation, mode: DisplayMode) {
    setConvoModes((prev) => {
      const next = { ...prev, [normalizeNumber(c.contact_number)]: mode };
      try {
        localStorage.setItem("convoModes", JSON.stringify(next));
      } catch {}
      return next;
    });
  }
  function titleFor(c: DbConversation): string {
    const name = nameFor(c.contact_number);
    if (modeFor(c) === "name" && name) return name;
    return formatNumber(c.contact_number);
  }
  function subFor(c: DbConversation): string | null {
    const name = nameFor(c.contact_number);
    if (modeFor(c) === "name") return name ? formatNumber(c.contact_number) : null;
    return name ?? null;
  }

  // Tell the top-bar badge to recount immediately (its realtime can lag).
  function notifyUnread() {
    try {
      window.dispatchEvent(new Event("chat:unread"));
    } catch {}
  }

  // ----- load conversations for the active company -----
  const loadConversations = useCallback(async () => {
    const seq = ++listSeqRef.current;
    if (!companyId) return;
    const rows = await fetchConversations(companyId);
    // Failed: keep what's on screen. Superseded: a newer load will win.
    if (!rows || seq !== listSeqRef.current) return;

    // A message in the thread being read right now is already read.
    const openId = openedIdRef.current;
    const reading =
      openId === activeIdRef.current &&
      threadShownRef.current &&
      document.visibilityState === "visible";
    const open = reading ? rows.find((c) => c.id === openId) : undefined;
    if (open && open.unread > 0) {
      open.unread = 0;
      patchConversation(open.id, { unread: 0 }).then(notifyUnread);
    }
    setConversations(rows);
    notifyUnread();
  }, [companyId]);

  // ----- load the open thread (ignores replies for a thread we've since left) -----
  const loadThread = useCallback(async (id: string) => {
    const rows = await fetchMessages(id);
    if (rows && activeIdRef.current === id) setMessages(rows);
  }, []);

  const handleRefresh = useCallback(async () => {
    // Spin for at least one full rotation, even if the reload is instant.
    setRefreshing(true);
    const minSpin = new Promise((res) => setTimeout(res, 600));
    try {
      await Promise.all([
        loadConversations(),
        activeIdRef.current ? loadThread(activeIdRef.current) : null,
        minSpin,
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [loadConversations, loadThread]);

  useEffect(() => {
    setConversations([]); // never show the previous company's list
    loadConversations();
  }, [loadConversations]);

  // ----- load the labels for the company's Twilio numbers -----
  useEffect(() => {
    if (!companyId) {
      setNumberLabels({});
      return;
    }
    let cancelled = false;
    fetchNumbers(companyId).then((rows) => {
      if (cancelled) return;
      const map: Record<string, string> = {};
      for (const n of rows) {
        if (n.label) map[normalizeNumber(n.phone_number)] = n.label;
      }
      setNumberLabels(map);
    });
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    loadThread(activeId);
  }, [activeId, loadThread]);

  // ----- live updates: reload the list and the open thread -----
  // "chat:sync" comes from LiveSync (server ping, push, app reopened, backup
  // check). The database subscription stays as an extra source.
  useEffect(() => {
    if (!companyId) return;
    const syncAll = () => {
      if (activeIdRef.current) loadThread(activeIdRef.current);
      loadConversations();
    };
    window.addEventListener("chat:sync", syncAll);
    const supabase = createClient();
    const channel = supabase
      .channel(`company-${companyId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages", filter: `company_id=eq.${companyId}` },
        syncAll
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "conversations", filter: `company_id=eq.${companyId}` },
        () => loadConversations()
      )
      .subscribe();
    return () => {
      window.removeEventListener("chat:sync", syncAll);
      supabase.removeChannel(channel);
    };
  }, [companyId, loadConversations, loadThread]);

  // ----- keep the newest message in view -----
  // A chat always opens at the bottom and stays there while its size changes:
  // messages arriving, photos finishing loading, the phone keyboard opening, or
  // the pane appearing from behind the list. If the user scrolls up to read
  // older messages, leave them there until they come back down.
  const hasActive = Boolean(active);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const follow = () => {
      if (stickRef.current) el.scrollTop = el.scrollHeight;
    };
    const onScroll = () => {
      if (el.clientHeight === 0) return; // hidden behind the list on phones
      stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    };
    const ro = new ResizeObserver(follow);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", onScroll);
    };
  }, [hasActive]);

  const scrollToNewest = useCallback(() => {
    stickRef.current = true;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    scrollToNewest();
  }, [activeId, scrollToNewest]);

  // Auto-grow the reply box as the user types multiple lines. It never shrinks
  // below one line (min-height in CSS) and never grows past MAX; only past MAX
  // does a scrollbar appear — otherwise overflow is hidden so no stray
  // scrollbar thumb shows up.
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    const MAX = 128; // px — matches the max-h-32 utility below
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, MAX);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > MAX ? "auto" : "hidden";
  }, [draft, activeId]);

  // ----- photos and emoji belong to the open chat -----
  // Unsent photos are dropped on switching chats, so they can't go to the wrong
  // person.
  useEffect(() => {
    return () => {
      setPhotos((prev) => {
        prev.forEach((p) => URL.revokeObjectURL(p.url));
        return [];
      });
      setEmojiOpen(false);
    };
  }, [activeId]);

  useEffect(() => {
    if (!emojiOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!composerBoxRef.current?.contains(e.target as Node)) setEmojiOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEmojiOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [emojiOpen]);

  function addEmoji(emoji: string) {
    const at = Math.min(caretRef.current, draft.length);
    const next = at + emoji.length;
    caretRef.current = next;
    setDraft((d) => d.slice(0, at) + emoji + d.slice(at));
    // On phones, leave the box alone: focusing it would bring up the keyboard.
    if (isDesktop) {
      requestAnimationFrame(() => {
        composerRef.current?.focus();
        composerRef.current?.setSelectionRange(next, next);
      });
    }
  }

  async function addPhotos(files: File[]) {
    const chatId = activeId;
    const room = MAX_PHOTOS - photos.length;
    setSendError(files.length > room ? `You can send up to ${MAX_PHOTOS} photos at a time.` : "");
    setAddingPhotos(true);
    for (const file of files.slice(0, room)) {
      try {
        const blob = await preparePhoto(file);
        if (activeIdRef.current !== chatId) break; // moved to another chat
        const photo = { id: ++photoIdRef.current, blob, url: URL.createObjectURL(blob) };
        setPhotos((prev) => [...prev, photo]);
      } catch {
        if (activeIdRef.current === chatId) {
          setSendError(`Could not open "${file.name}". Try a JPG or PNG photo.`);
        }
      }
    }
    setAddingPhotos(false);
  }

  function dropPhotos(ids: number[]) {
    photos.filter((p) => ids.includes(p.id)).forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos((prev) => prev.filter((p) => !ids.includes(p.id)));
  }

  // ----- Android back button: return to the list instead of leaving the app -----
  // When a chat opens on a phone, push a history entry. The hardware/gesture
  // back button then pops that entry (popstate) and we show the list again.
  useEffect(() => {
    if (isDesktop) return;
    if (mobilePane === "chat" && !pushedRef.current) {
      window.history.pushState({ chatPane: true }, "");
      pushedRef.current = true;
    }
  }, [mobilePane, isDesktop]);

  useEffect(() => {
    const onPop = () => {
      pushedRef.current = false;
      setMobilePane("list");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Tapping "Chat Console" in the top bar returns to the conversation list,
  // even when we're already on /chat with a conversation open on mobile.
  useEffect(() => {
    const goHome = () => {
      if (pushedRef.current) {
        // Consume the history entry we pushed when the chat opened; the
        // popstate handler above then flips the pane back to the list.
        window.history.back();
      } else {
        setMobilePane("list");
      }
    };
    window.addEventListener("chat:home", goHome);
    return () => window.removeEventListener("chat:home", goHome);
  }, []);

  // ----- desktop breakpoint + saved widths/modes -----
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const apply = () => setIsDesktop(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    try {
      const saved = localStorage.getItem("listWidth");
      if (saved) setListWidth(clampWidth(parseInt(saved, 10)));
      const modes = localStorage.getItem("convoModes");
      if (modes) setConvoModes(JSON.parse(modes));
    } catch {}
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    try {
      localStorage.setItem("listWidth", String(listWidth));
    } catch {}
  }, [listWidth, isDesktop]);

  function startDrag(e: React.MouseEvent) {
    e.preventDefault();
    draggingRef.current = true;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (ev: MouseEvent) => {
      if (draggingRef.current) setListWidth(clampWidth(ev.clientX));
    };
    const onUp = () => {
      draggingRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  // ----- derived lists -----
  const tabStats = useMemo(() => {
    const blank = () => ({ total: 0, unread: 0 });
    const s: Record<ConvoStatus, { total: number; unread: number }> = {
      inbox: blank(), blocked: blank(), archived: blank(),
    };
    conversations.forEach((c) => {
      s[c.status].total += 1;
      if (c.unread > 0) s[c.status].unread += 1;
    });
    return s;
  }, [conversations]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = conversations.filter((c) => c.status === tab);
    if (!q) return rows;
    return rows.filter((c) => {
      const name = nameFor(c.contact_number)?.toLowerCase() ?? "";
      return c.contact_number.includes(q) || name.includes(q);
    });
  }, [conversations, tab, search, nameFor]);

  // Keep a valid active conversation for the current tab.
  useEffect(() => {
    if (!active || active.status !== tab) {
      setActiveId(filtered[0]?.id ?? "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, conversations]);

  function openConversation(id: string) {
    openedIdRef.current = id;
    scrollToNewest();
    setActiveId(id);
    setMobilePane("chat");
    setSendError("");
    const c = conversations.find((x) => x.id === id);
    if (c && c.unread > 0) {
      setConversations((prev) => prev.map((x) => (x.id === id ? { ...x, unread: 0 } : x)));
      patchConversation(id, { unread: 0 }).then(notifyUnread);
    }
  }

  // Return to the list. If we pushed a history entry when opening the chat,
  // consume it via history.back() so the browser/Android back stack stays in
  // sync; otherwise just switch panes.
  function goBackToList() {
    if (pushedRef.current) {
      window.history.back();
    } else {
      setMobilePane("list");
    }
  }

  async function onSend() {
    const body = draft.trim();
    if ((!body && photos.length === 0) || !active || sending || addingPhotos) return;
    setEmojiOpen(false);
    setSending(true);
    setSendError("");
    const res = await sendMessage(
      active.id,
      body,
      photos.map((p) => p.blob)
    );
    setSending(false);
    if (!res.ok) {
      setSendError(res.error ?? "Failed to send.");
      if (res.sentPhotos) {
        // Some went out (the text goes with the first): keep only the rest.
        dropPhotos(photos.slice(0, res.sentPhotos).map((p) => p.id));
        setDraft("");
      }
      return;
    }
    setDraft("");
    dropPhotos(photos.map((p) => p.id));
    scrollToNewest();
    loadThread(active.id);
    loadConversations();
  }

  function setStatus(id: string, status: ConvoStatus) {
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, status } : c)));
    patchConversation(id, { status });
    goBackToList();
  }
  function toggleMute(c: DbConversation) {
    setConversations((prev) => prev.map((x) => (x.id === c.id ? { ...x, muted: !x.muted } : x)));
    patchConversation(c.id, { muted: !c.muted });
  }
  async function removeConvo(id: string) {
    // Optimistically drop it, but keep a snapshot so we can restore it if the
    // database refuses the delete (e.g. a missing RLS policy).
    const snapshot = conversations;
    setConversations((prev) => prev.filter((c) => c.id !== id));
    goBackToList();
    const res = await deleteConversation(id);
    if (!res.ok) {
      setConversations(snapshot);
      setActiveId(id);
      setDeleteError(res.error ?? "Could not delete this conversation.");
    }
  }

  const activeName = active ? nameFor(active.contact_number) : undefined;
  const showEmpty = !companyLoading && !companyId;

  return (
    <div className="h-full p-2 sm:p-3 md:p-4">
      <div className="h-full flex rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-soft overflow-hidden">
        {/* LEFT: conversation list */}
        <aside
          style={isDesktop ? { width: listWidth } : undefined}
          className={`${mobilePane === "chat" ? "hidden" : "flex"} md:flex w-full shrink-0 flex-col border-r border-slate-200 dark:border-slate-800`}
        >
          <div className="px-4 pt-4 pb-2 flex items-start justify-between">
            <div>
              <h2 className="font-semibold tracking-tight">Messages</h2>
              <p className="text-xs text-slate-400">Incoming SMS to your numbers</p>
            </div>
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 active:scale-90 transition-transform disabled:opacity-60"
              title="Refresh"
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={refreshing ? "animate-spin" : ""}>
                <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
            </button>
          </div>

          {deleteError && (
            <div className="mx-3 mb-2 flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-3 py-2 text-xs text-red-600 dark:text-red-400">
              <span className="flex-1">{deleteError}</span>
              <button
                onClick={() => setDeleteError("")}
                className="shrink-0 font-semibold hover:underline"
                aria-label="Dismiss"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Tabs */}
          <div className="px-1 flex items-center border-b border-slate-200 dark:border-slate-800">
            {TABS.map((t) => {
              const on = tab === t.key;
              const unread = tabStats[t.key].unread;
              return (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  className={`relative flex items-center justify-center gap-1 h-9 text-sm font-medium border-b-2 -mb-px transition-colors flex-1 ${
                    compactPad ? "px-0.5" : "px-1"
                  } ${
                    on
                      ? "border-brand-600 text-brand-700 dark:text-brand-300"
                      : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                >
                  <span className="shrink-0">{t.icon}</span>
                  <span className="whitespace-nowrap">{t.label}</span>
                  {unread > 0 && (
                    <span className="text-[11px] font-semibold rounded-full px-1.5 shrink-0 bg-red-500 text-white">
                      {unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Search */}
          <div className="p-3">
            <div className="flex items-center gap-2 rounded-lg bg-slate-100 dark:bg-slate-800 px-3 h-10">
              <svg viewBox="0 0 24 24" width="16" height="16" className="text-slate-400" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3-3" />
              </svg>
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search conversations"
                className="bg-transparent outline-none text-sm w-full placeholder:text-slate-400"
              />
            </div>
          </div>

          {/* Rows */}
          <div className="flex-1 overflow-y-auto scroll-thin px-2 pb-2">
            {filtered.map((c) => {
              const on = c.id === activeId;
              const title = titleFor(c);
              const sub = subFor(c);
              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openConversation(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openConversation(c.id);
                    }
                  }}
                  className={`w-full flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-left transition-colors mb-0.5 cursor-pointer ${
                    on ? "bg-brand-50 dark:bg-brand-600/15" : "hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  <Avatar label={title} color={colorFor(c.contact_number)} channel={c.channel ?? "sms"} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium truncate flex items-center gap-1">
                        {title}
                        {c.muted && <MuteIcon />}
                      </span>
                      <span className="flex flex-col items-end shrink-0 leading-tight">
                        <span className={`text-[11px] ${c.unread > 0 ? "text-brand-600 dark:text-brand-400 font-semibold" : "text-slate-400"}`}>
                          {listStamp(c.last_message_at)}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {formatNumber(c.our_number)}
                        </span>
                        {numberLabels[normalizeNumber(c.our_number)] && (
                          <span className="text-[11px] text-black dark:text-white truncate max-w-[150px]">
                            To: {numberLabels[normalizeNumber(c.our_number)]}
                          </span>
                        )}
                      </span>
                    </div>
                    {sub && <div className="text-xs text-slate-400 truncate">{sub}</div>}
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <span className="text-sm text-slate-500 dark:text-slate-400 truncate">
                        {c.last_direction === "out" ? "You: " : ""}
                        {c.last_body || (c.last_direction ? "📷 Photo" : "No messages yet")}
                      </span>
                      {c.unread > 0 && (
                        <span className="shrink-0 bg-brand-600 text-white text-[11px] font-semibold rounded-full min-w-[20px] h-5 px-1.5 flex items-center justify-center">
                          {c.unread}
                        </span>
                      )}
                    </div>
                  </div>
                  {(tab === "blocked" || tab === "archived") && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setStatus(c.id, "inbox");
                      }}
                      title="Move to Inbox"
                      aria-label="Move to Inbox"
                      className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-brand-600 hover:bg-brand-50 dark:hover:bg-brand-600/15"
                    >
                      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M22 12h-6l-2 3h-4l-2-3H2" />
                        <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z" />
                      </svg>
                    </button>
                  )}
                </div>
              );
            })}
            {filtered.length === 0 && (
              <p className="text-center text-sm text-slate-400 p-6">
                {showEmpty ? "No company selected." : "Nothing here yet."}
              </p>
            )}
          </div>

          {/* Footer */}
          <div className="px-4 h-9 shrink-0 border-t border-slate-200 dark:border-slate-800 flex items-center justify-center text-xs text-slate-400">
            {tabStats[tab].unread > 0 ? (
              <span>
                <span className="text-red-500 font-semibold">{tabStats[tab].unread}</span>
                <span>/{tabStats[tab].total} unread</span>
              </span>
            ) : (
              <span>{tabStats[tab].total} {tabStats[tab].total === 1 ? "chat" : "chats"}</span>
            )}
          </div>
        </aside>

        {/* Divider */}
        <div
          onMouseDown={startDrag}
          className="hidden md:flex group w-1.5 shrink-0 cursor-col-resize items-center justify-center hover:bg-brand-500/20 active:bg-brand-500/30 transition-colors"
          title="Drag to resize"
        >
          <span className="h-8 w-0.5 rounded-full bg-slate-300 dark:bg-slate-700 group-hover:bg-brand-500 transition-colors" />
        </div>

        {/* RIGHT: chat pane */}
        <section className={`${mobilePane === "list" ? "hidden" : "flex"} md:flex flex-1 min-w-0 flex-col`}>
          {active ? (
            <>
              {/* Header */}
              <div className="shrink-0 px-2 md:px-4 py-1 md:py-2 border-b border-slate-200 dark:border-slate-800">
              <div className="md:min-h-10 flex items-center gap-1 md:gap-2">
                <button
                  onClick={goBackToList}
                  className="md:hidden w-6 h-9 shrink-0 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label="Back"
                >
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                </button>

                <ChannelBadge channel={active.channel ?? "sms"} />
                <div className="flex items-center gap-2 min-w-0 shrink-0 md:shrink">
                  <span className="flex items-center gap-0.5 min-w-0">
                    <Chip active={modeFor(active) === "number"} onClick={() => setMode(active, "number")}>
                      {formatNumber(active.contact_number)}
                    </Chip>
                    <CopyBtn key={active.id} text={formatNumber(active.contact_number)} what="number" />
                  </span>
                  {activeName && (
                    <span className="hidden md:flex min-w-0">
                      <Chip active={modeFor(active) === "name"} onClick={() => setMode(active, "name")}>
                        {activeName}
                      </Chip>
                    </span>
                  )}
                  <span className="text-xs text-slate-400 hidden md:block whitespace-nowrap">
                    via {formatNumber(active.our_number)}
                  </span>
                  {numberLabels[normalizeNumber(active.our_number)] && (
                    <span className="text-xs text-black dark:text-white truncate hidden md:block">
                      To: {numberLabels[normalizeNumber(active.our_number)]}
                    </span>
                  )}
                </div>

                {/* Phones: same row as the number; buttons share the space left. */}
                <div className="flex-1 min-w-0 md:flex-none md:ml-auto flex items-center justify-end md:gap-0.5">
                  <IconBtn title={active.muted ? "Unmute" : "Mute"} onClick={() => toggleMute(active)} active={active.muted}>
                    {active.muted ? <MuteIcon big /> : <BellIcon />}
                  </IconBtn>
                  <IconBtn
                    title={active.status === "archived" ? "Move to Inbox" : "Archive"}
                    onClick={() => setStatus(active.id, active.status === "archived" ? "inbox" : "archived")}
                    active={active.status === "archived"}
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="4" rx="1" />
                      <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
                    </svg>
                  </IconBtn>
                  <IconBtn
                    title={active.status === "blocked" ? "Unblock" : "Block"}
                    onClick={() => setStatus(active.id, active.status === "blocked" ? "inbox" : "blocked")}
                    danger
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <path d="m4.9 4.9 14.2 14.2" strokeLinecap="round" />
                    </svg>
                  </IconBtn>
                  <IconBtn title="Delete" onClick={() => removeConvo(active.id)} danger>
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                    </svg>
                  </IconBtn>
                </div>
              </div>

              {/* Phones: compact second row — contact name (if any) + source. */}
              {(activeName || numberLabels[normalizeNumber(active.our_number)]) && (
                <div className="md:hidden flex items-center justify-center gap-2 text-xs leading-none pb-0.5">
                  {activeName && (
                    <button
                      onClick={() => setMode(active, "name")}
                      title="Set as the label shown in the list"
                      className={`px-2 py-1 rounded-md font-medium truncate max-w-[45vw] ${
                        modeFor(active) === "name"
                          ? "bg-brand-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {activeName}
                    </button>
                  )}
                  {numberLabels[normalizeNumber(active.our_number)] && (
                    <span className="text-black dark:text-white truncate py-0.5">
                      To: {numberLabels[normalizeNumber(active.our_number)]}
                    </span>
                  )}
                </div>
              )}
              </div>

              {/* Messages */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto scroll-thin chat-canvas px-3 sm:px-6 py-4">
                <div className="max-w-3xl mx-auto flex flex-col gap-1.5">
                  {renderWithDayDividers(messages)}
                </div>
              </div>

              {/* Composer */}
              <div ref={composerBoxRef} className="relative shrink-0 border-t border-slate-200 dark:border-slate-800">
                {emojiOpen && <EmojiPicker onPick={addEmoji} />}
                {sendError && <p className="px-4 pt-2 text-xs text-red-500">{sendError}</p>}
                {(photos.length > 0 || addingPhotos) && (
                  <div className="px-3 sm:px-4 pt-3 flex flex-wrap items-center gap-2">
                    {photos.map((p, i) => (
                      <span key={p.id} className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.url} alt={`Photo ${i + 1} to send`} className="w-16 h-16 rounded-lg object-cover" />
                        <button
                          type="button"
                          onClick={() => dropPhotos([p.id])}
                          disabled={sending}
                          title="Remove photo"
                          aria-label={`Remove photo ${i + 1}`}
                          className="absolute top-0 right-0 w-7 h-7 rounded-lg flex items-center justify-center bg-black/60 hover:bg-black/80 text-white disabled:opacity-40"
                        >
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                            <path d="M6 6l12 12M18 6 6 18" />
                          </svg>
                        </button>
                      </span>
                    ))}
                    {addingPhotos && <span className="text-xs text-slate-500 dark:text-slate-400">Adding photo…</span>}
                  </div>
                )}
                <div className="px-3 sm:px-4 py-3 flex items-end gap-2 sm:gap-3">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = ""; // so the same photo can be picked again
                      if (files.length) addPhotos(files);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={sending || addingPhotos || photos.length >= MAX_PHOTOS}
                    title="Add photo"
                    aria-label="Add photo"
                    className="w-10 h-11 shrink-0 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-brand-600 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                  >
                    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7M16 5h6M19 2v6" />
                      <circle cx="9" cy="9" r="2" />
                      <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
                    </svg>
                  </button>
                  <div className="relative flex-1 min-w-0 flex">
                  <textarea
                    ref={composerRef}
                    value={draft}
                    onChange={(e) => {
                      caretRef.current = e.target.selectionEnd;
                      setDraft(e.target.value);
                    }}
                    onSelect={(e) => {
                      caretRef.current = e.currentTarget.selectionEnd;
                    }}
                    onFocus={() => {
                      // Phones: the keyboard takes the emoji panel's place.
                      if (!isDesktop) setEmojiOpen(false);
                    }}
                    onKeyDown={(e) => {
                      // Desktop: Enter sends, Shift+Enter makes a new line.
                      // Mobile: Enter always makes a new line — only the Send
                      // button sends the message.
                      if (e.key === "Enter" && !e.shiftKey && isDesktop) {
                        e.preventDefault();
                        onSend();
                      }
                    }}
                    rows={1}
                    placeholder="Type a reply…"
                    className="w-full resize-none rounded-xl bg-slate-100 dark:bg-slate-800 pl-4 pr-11 py-2.5 text-sm leading-6 outline-none focus:ring-2 focus:ring-brand-500/40 placeholder:text-slate-400 min-h-[44px] max-h-32 overflow-y-hidden scroll-thin"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      if (isDesktop) e.preventDefault(); // keep typing where you were
                    }}
                    onClick={() => {
                      if (!isDesktop) composerRef.current?.blur();
                      setEmojiOpen((v) => !v);
                    }}
                    title="Emoji"
                    aria-label="Emoji"
                    aria-expanded={emojiOpen}
                    className={`absolute right-0.5 bottom-0.5 w-10 h-10 rounded-xl flex items-center justify-center transition-colors ${
                      emojiOpen ? "text-brand-600 dark:text-brand-400" : "text-slate-500 dark:text-slate-400 hover:text-brand-600"
                    }`}
                  >
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01" />
                    </svg>
                  </button>
                  </div>
                  <button
                    onClick={onSend}
                    disabled={(!draft.trim() && photos.length === 0) || sending || addingPhotos}
                    className="h-11 px-5 shrink-0 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium flex items-center justify-center disabled:opacity-40 transition-colors"
                  >
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-slate-400 chat-canvas text-sm px-6 text-center">
              {showEmpty
                ? "Select a company to see conversations."
                : "Select a conversation, or wait for the first message to arrive."}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function clampWidth(px: number): number {
  const min = 300;
  const max = typeof window !== "undefined" ? Math.min(620, window.innerWidth - 360) : 620;
  return Math.max(min, Math.min(px, Math.max(min, max)));
}

function renderWithDayDividers(messages: DbMessage[]) {
  const out: React.ReactNode[] = [];
  let lastDay = "";
  for (const m of messages) {
    const day = dayLabel(m.created_at);
    if (day !== lastDay) {
      lastDay = day;
      out.push(
        <div key={`day-${m.id}`} className="self-center my-3">
          <span className="bg-white/80 dark:bg-slate-800/80 backdrop-blur text-slate-500 dark:text-slate-400 text-[11px] uppercase tracking-wide rounded-full px-3 py-1 shadow-soft">
            {day}
          </span>
        </div>
      );
    }
    out.push(<Bubble key={m.id} m={m} />);
  }
  return out;
}

function Bubble({ m }: { m: DbMessage }) {
  const out = m.direction === "out";
  return (
    <div className={`flex items-center gap-1 ${out ? "justify-end" : "justify-start"}`}>
      <div
        className={`relative max-w-[80%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 text-sm shadow-soft ${
          out ? "bg-brand-600 text-white rounded-br-md" : "bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-bl-md"
        }`}
      >
        {m.media_urls && m.media_urls.length > 0 && (
          <span className="block mb-1 space-y-1">
            {m.media_urls.map((_, i) => (
              <span key={i} className="relative block w-fit min-w-[96px] min-h-[48px]">
                <a
                  href={`/api/media?m=${m.id}&i=${i}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open full size"
                  className="block"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/media?m=${m.id}&i=${i}`}
                    alt="Attachment"
                    className="rounded-lg max-w-full max-h-72 object-cover block"
                  />
                </a>
                <a
                  href={`/api/media?m=${m.id}&i=${i}&dl=1`}
                  download
                  title="Download"
                  aria-label="Download attachment"
                  className="absolute top-1.5 right-1.5 w-9 h-9 rounded-lg flex items-center justify-center bg-black/55 hover:bg-black/75 text-white transition-colors"
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v12M7 10l5 5 5-5M4 21h16" />
                  </svg>
                </a>
              </span>
            ))}
          </span>
        )}
        {m.body && <span className="whitespace-pre-wrap break-words">{m.body}</span>}
        <span className="inline-flex items-center gap-1 float-right ml-2 mt-1 translate-y-0.5">
          <span className={`text-[10px] ${out ? "text-white/70" : "text-slate-400"}`}>
            {timeShort(m.created_at)}
          </span>
          {out && <Ticks status={m.status} />}
        </span>
      </div>
      {!out && m.body && <CopyBtn text={m.body} what="message" />}
    </div>
  );
}

function Ticks({ status }: { status: string | null }) {
  const read = status === "read";
  const single = status === "queued" || status === "sent" || status === "sending";
  const color = read ? "#a5f3fc" : "rgba(255,255,255,0.7)";
  if (single) {
    return (
      <svg viewBox="0 0 16 11" width="14" height="11" fill={color}>
        <path d="M11.07.65 5.4 6.32 3.03 3.95l-.7.7L5.4 7.72 11.77 1.35z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 11" width="16" height="11" fill={color}>
      <path d="M11.07.65 5.4 6.32 4.7 5.6l5.67-5.66zM14.07.65 8.4 6.32 6.03 3.95l-.7.7L8.4 7.72 14.77 1.35z" />
    </svg>
  );
}

function ChannelIcon({ channel, size = 22 }: { channel: "sms" | "whatsapp"; size?: number }) {
  if (channel === "whatsapp") {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.885-9.885 9.885M20.52 3.449C18.24 1.245 15.24 0 12.045 0 5.463 0 .104 5.334.101 11.892c0 2.096.549 4.14 1.595 5.945L0 24l6.335-1.652a12.062 12.062 0 005.71 1.447h.006c6.585 0 11.946-5.336 11.949-11.896C24 8.552 22.746 5.55 20.52 3.449" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8l-4 4V5a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

function ChannelBadge({ channel }: { channel: "sms" | "whatsapp" }) {
  const isWa = channel === "whatsapp";
  return (
    <span
      className="w-5 h-5 md:w-7 md:h-7 p-0.5 md:p-0 rounded-full flex items-center justify-center text-white shrink-0 shadow-soft"
      style={{ backgroundColor: isWa ? "#25D366" : "#64748b" }}
      title={isWa ? "WhatsApp" : "SMS"}
      aria-label={isWa ? "WhatsApp conversation" : "SMS conversation"}
    >
      <ChannelIcon channel={channel} size={16} />
    </span>
  );
}

function Avatar({
  label,
  color,
  channel,
}: {
  label: string;
  color: string;
  channel: "sms" | "whatsapp";
}) {
  const isWa = channel === "whatsapp";
  return (
    <div
      className="w-11 h-11 rounded-full flex items-center justify-center text-white shrink-0 shadow-soft"
      style={{ backgroundColor: isWa ? "#25D366" : color }}
      title={`${label} · ${isWa ? "WhatsApp" : "SMS"}`}
      aria-label={isWa ? "WhatsApp conversation" : "SMS conversation"}
    >
      <ChannelIcon channel={channel} size={22} />
    </div>
  );
}

function Chip({ children, active, onClick }: { children: React.ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="Set as the label shown in the list"
      className={`px-1.5 md:px-2.5 h-7 rounded-lg text-sm font-medium truncate max-w-[45vw] transition-colors ${
        active ? "bg-brand-600 text-white" : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
      }`}
    >
      {children}
    </button>
  );
}

function IconBtn({
  children, title, onClick, danger = false, active = false,
}: {
  children: React.ReactNode; title: string; onClick: () => void; danger?: boolean; active?: boolean;
}) {
  const base = "flex-1 min-w-0 max-w-9 h-9 md:flex-none md:w-9 rounded-lg flex items-center justify-center transition-colors";
  const tone = danger
    ? "text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"
    : active
      ? "text-brand-600 bg-brand-50 dark:bg-brand-600/15"
      : "text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-800";
  return (
    <button onClick={onClick} title={title} className={`${base} ${tone}`}>
      {children}
    </button>
  );
}

// Copies `text` and shows a green check for a moment.
function CopyBtn({ text, what }: { text: string; what: "number" | "message" }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard blocked — leave the icon unchanged so it doesn't look copied.
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={copied ? "Copied" : `Copy ${what}`}
      aria-label={copied ? "Copied" : `Copy ${what}`}
      className={`${what === "number" ? "w-6 md:w-8" : "w-8"} h-8 shrink-0 rounded-lg flex items-center justify-center transition-colors ${
        copied
          ? "text-green-600 dark:text-green-400"
          : "text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-200 dark:hover:bg-slate-800"
      }`}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {copied ? (
          <path d="M20 6 9 17l-5-5" />
        ) : (
          <>
            <rect x="9" y="9" width="12" height="12" rx="2" />
            <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
          </>
        )}
      </svg>
    </button>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  );
}

function MuteIcon({ big = false }: { big?: boolean }) {
  const s = big ? 18 : 13;
  return (
    <svg viewBox="0 0 24 24" width={s} height={s} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-slate-400">
      <path d="M18 8a6 6 0 0 0-9.3-5M6 8c0 7-3 9-3 9h13M13.7 21a2 2 0 0 1-3.4 0M2 2l20 20" />
    </svg>
  );
}
