import { useState } from "react";
import { AccountCard, AuthPanel, type Account } from "./Account";
import { getPrefs, setPrefs, type Prefs } from "./lib";

const ITEMS: { key: keyof Prefs; label: string; hint: string; icon: string }[] = [
  { key: "sound", label: "الصوت", hint: "نغمات النقلات والأخذ والكش وحل الألغاز", icon: "🔊" },
  { key: "vibration", label: "الاهتزاز", hint: "اهتزاز خفيف عند الأحداث المهمة على الجوال", icon: "📳" },
  { key: "reduceMotion", label: "تقليل الحركة", hint: "يخفف حركات الواجهة والانتقالات", icon: "🐢" },
  {
    key: "confirmResign",
    label: "تأكيد الاستسلام",
    hint: "يسألك قبل الاستسلام حتى ما تضغطه بالغلط",
    icon: "🏳️",
  },
  {
    key: "autoQueen",
    label: "الترقية التلقائية لملكة",
    hint: "يرقّي البيدق لملكة مباشرة دون منتقي",
    icon: "♛",
  },
  {
    key: "showLegalMoves",
    label: "إظهار النقلات القانونية",
    hint: "نقاط على المربعات التي تقدر القطعة تروح لها",
    icon: "🎯",
  },
];

/** صفحة الإعدادات: تفضيلات اللعب محفوظة على الجهاز، والحساب وتسجيل الخروج. */
export function Settings({
  account,
  sessionToken,
  onSessionChange,
}: {
  account: Account | null;
  sessionToken: string | null;
  onSessionChange: (token: string | null) => void;
}) {
  const [prefs, setPrefsState] = useState<Prefs>(() => getPrefs());
  const toggle = (key: keyof Prefs) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    setPrefsState(next);
  };

  return (
    <main className="screen-enter mx-auto w-full max-w-2xl px-4 pb-32">
      <h2 className="py-4 text-2xl font-extrabold">الإعدادات ⚙️</h2>

      <section className="glass-panel p-2" aria-label="تفضيلات اللعب">
        <ul className="divide-y divide-[var(--border)]">
          {ITEMS.map(({ key, label, hint, icon }) => (
            <li key={key}>
              <button
                type="button"
                role="switch"
                aria-checked={prefs[key]}
                aria-label={`${label}: ${prefs[key] ? "مفعّل" : "موقف"}`}
                onClick={() => toggle(key)}
                className="flex w-full items-center gap-3 px-3 py-3.5 text-right"
              >
                <span className="text-2xl" aria-hidden="true">
                  {icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{label}</span>
                  <span className="block text-sm text-[var(--dim)]">{hint}</span>
                </span>
                <span
                  aria-hidden="true"
                  className="relative h-8 w-14 shrink-0 rounded-full transition-colors"
                  style={{
                    background: prefs[key] ? "var(--accent)" : "rgba(255,255,255,.14)",
                    boxShadow: "inset 0 1px 3px rgba(0,0,0,.45)",
                  }}
                >
                  <span
                    className="absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all"
                    style={{ insetInlineStart: prefs[key] ? "1.65rem" : "0.25rem" }}
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <p className="mt-2 text-sm text-[var(--dim)]">
        التفضيلات محفوظة على هذا الجهاز وتُطبق مباشرة في مبارياتك.
      </p>

      <h3 className="mt-6 mb-3 text-lg font-extrabold">الحساب</h3>
      {account && sessionToken ? (
        <AccountCard account={account} sessionToken={sessionToken} onSessionChange={onSessionChange} />
      ) : (
        <AuthPanel onAuth={onSessionChange} />
      )}

      <p className="mt-6 text-center text-sm text-[var(--dim)]">
        <span dir="ltr" className="font-bold">
          checkmate.net
        </span>{" "}
        · المحرك <span dir="ltr">Stockfish 11</span> عند توفره (GPL-3.0)
      </p>
      <p className="mt-2 text-center">
        <a
          href="https://github.com/faisal-github361/checkmate"
          target="_blank"
          rel="noreferrer"
          className="btn-card inline-flex items-center gap-2 px-4 py-2.5 font-bold"
          aria-label="كود المشروع على GitHub: faisal-github361/checkmate"
        >
          <span aria-hidden="true">🐙</span>
          كود المشروع على GitHub
          <span dir="ltr" className="text-sm text-[var(--dim)]">
            faisal-github361/checkmate
          </span>
        </a>
      </p>
    </main>
  );
}
