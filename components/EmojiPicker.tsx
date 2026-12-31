"use client";

import { useEffect, useState } from "react";

const GROUPS: { icon: string; label: string; emojis: string }[] = [
  {
    icon: "😀",
    label: "Smileys",
    emojis:
      "😀 😃 😄 😁 😆 😅 😂 🤣 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 🤗 🤭 🤫 🤔 🤐 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 😴 😷 🤒 🤕 🤧 🥵 🥶 🤯 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😨 😰 😥 😢 😭 😱 😣 😞 😓 😩 😫 🥱 😤 😡 😠 👻 🤖",
  },
  {
    icon: "👍",
    label: "Hands and people",
    emojis:
      "👍 👎 👌 🤝 🙏 👏 🙌 👋 🤚 ✋ 🖐️ 🤞 ✌️ 🤟 🤙 👈 👉 👆 👇 ☝️ ✊ 👊 🤛 🤜 💪 👀 🙋 🙋‍♂️ 🙋‍♀️ 🤷 🤷‍♂️ 🤷‍♀️ 🤦 🤦‍♂️ 🤦‍♀️ 👨‍🔧 👩‍🔧 👷 👮 🧑‍💻 👨 👩 👶 👪",
  },
  {
    icon: "🔑",
    label: "Work and travel",
    emojis:
      "🔑 🗝️ 🔐 🔒 🔓 🚪 🏠 🏡 🏢 🏪 🚗 🚙 🛻 🚐 🚚 🏍️ 🛞 ⛽ 🅿️ 🛠️ 🔧 🔨 🪛 🪚 ⚙️ 🧰 🔩 🔋 🔌 💡 📱 💻 📞 ☎️ 📷 📍 🗺️ 📅 🗓️ ⏰ ⏱️ ⌛ 📝 📄 🧾 📦 ✉️ 💬 💵 💰 💳 🪪",
  },
  {
    icon: "❤️",
    label: "Hearts and symbols",
    emojis:
      "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💯 ✅ ☑️ ✔️ ❌ ❗ ❓ ⚠️ 🚨 🛑 🚫 ⭐ 🌟 ✨ 🔥 💥 ⚡ 🎉 🎊 🎁 🏆 🥇 ➡️ ⬅️ ⬆️ ⬇️ 🔄 🆗 🆕 🆓 🔴 🟠 🟡 🟢 🔵 ⚫ ⚪",
  },
  {
    icon: "☀️",
    label: "Nature and food",
    emojis:
      "☀️ 🌤️ ⛅ ☁️ 🌧️ ⛈️ ❄️ ⛄ 🌈 🌙 🌹 🌸 🌻 🌲 🍀 🐶 🐱 🐻 🦁 🐝 🦋 🍎 🍌 🍓 🍉 🥑 🍞 🧀 🍔 🍟 🍕 🌮 🥗 🍣 🍦 🍰 🎂 🍪 ☕ 🍵 🥤 🍺 🍷 🥂 🍽️",
  },
];
const RECENT_KEY = "recentEmojis";
const RECENT_MAX = 16;

export default function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [group, setGroup] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
      if (Array.isArray(saved)) setRecent(saved.filter((e) => typeof e === "string"));
    } catch {}
  }, []);

  // The new order is saved now but shown next time the picker opens, so the
  // buttons don't move while someone is tapping.
  function pick(emoji: string) {
    onPick(emoji);
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
      const old: string[] = Array.isArray(saved) ? saved : [];
      const next = [emoji, ...old.filter((e) => e !== emoji)].slice(0, RECENT_MAX);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {}
  }

  const grid = (list: string[]) => (
    <div className="grid grid-cols-8">
      {list.map((e) => (
        <button
          key={e}
          type="button"
          // Keep the cursor in the message box on desktop.
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => pick(e)}
          aria-label={e}
          className="h-10 rounded-lg text-2xl leading-none flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition-transform"
        >
          {e}
        </button>
      ))}
    </div>
  );

  return (
    <div
      role="group"
      aria-label="Emoji"
      className="h-64 flex flex-col border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 md:absolute md:bottom-full md:right-4 md:mb-2 md:w-96 md:h-80 md:z-20 md:rounded-2xl md:border md:shadow-lg overflow-hidden"
    >
      <div className="shrink-0 flex border-b border-slate-200 dark:border-slate-800">
        {GROUPS.map((g, i) => (
          <button
            key={g.label}
            type="button"
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => setGroup(i)}
            title={g.label}
            aria-label={g.label}
            aria-pressed={i === group}
            className={`flex-1 h-10 text-lg border-b-2 ${
              i === group ? "border-brand-600" : "border-transparent opacity-60 hover:opacity-100"
            }`}
          >
            {g.icon}
          </button>
        ))}
      </div>
      <div key={group} className="flex-1 overflow-y-auto scroll-thin p-2">
        {group === 0 && recent.length > 0 && (
          <>
            <p className="px-1 text-xs text-slate-500 dark:text-slate-400">Recent</p>
            {grid(recent)}
            <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
          </>
        )}
        {grid(GROUPS[group].emojis.split(" "))}
      </div>
    </div>
  );
}
