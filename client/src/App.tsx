import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Color } from "../../server/src/chess";
import { api, type ApiResponse } from "./api";
import { GameVsComputer, type ComputerGameConfig } from "./GameVsComputer";
import { Online } from "./Online";
import { PuzzlesSection } from "./Puzzles";
import { Analysis } from "./Analysis";
import { ConfirmDialog } from "./Board";
import { PUZZLES, PUZZLE_SET_SIZE, puzzleRotation } from "./puzzleData";
import {
  AccountCard,
  AuthPanel,
  PublicProfileLookup,
  loadSessionToken,
  saveSessionToken,
  type Account,
} from "./Account";
import { useNow } from "./hooks";
import { Settings } from "./Settings";
import { stockfishAvailable } from "./stockfish";
import {
  DIFFICULTY_LABEL,
  DIFFICULTY_RATING,
  TIME_OPTIONS,
  applyPrefs,
  arNum,
  arSigned,
  formatCountdown,
  timeLabel,
  type Difficulty,
} from "./lib";

type State = ApiResponse<typeof api, "getState">;
type Tab = "home" | "play" | "puzzles" | "stats" | "settings";
export type OpponentKind = "online" | "computer" | "friend";
type View =
  | { kind: "tab"; tab: Tab }
  | { kind: "game"; config: ComputerGameConfig; key: number }
  | { kind: "analysis"; moves: string[]; playerColor: Color; backTab: Tab };

function PawnMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="13" r="7" fill="#cf9a4b" />
      <path d="M17 22h14l2.5 9h-19z" fill="#cf9a4b" />
      <rect x="12" y="33" width="24" height="5" rx="2" fill="#8a5a26" />
      <rect x="10" y="40" width="28" height="4" rx="2" fill="#cf9a4b" />
    </svg>
  );
}

function NavIcon({ tab }: { tab: Tab }) {
  const common = {
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (tab) {
    case "home":
      return (
        <svg {...common}>
          <path d="M3 11.5 12 4l9 7.5" />
          <path d="M5.5 10v9.5h13V10" />
        </svg>
      );
    case "play":
      return (
        <svg {...common}>
          <circle cx="12" cy="7" r="3.2" />
          <path d="M8.5 12h7l1.2 5H7.3z" />
          <path d="M5.5 20h13" />
        </svg>
      );
    case "settings":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3.2" />
          <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
        </svg>
      );
    case "puzzles":
      return (
        <svg {...common}>
          <path d="M10 4h4v3.2a2.3 2.3 0 1 0 4 0V4h2v6h-3.2a2.3 2.3 0 1 0 0 4H20v6H4v-6h3.2a2.3 2.3 0 1 0 0-4H4V4z" />
        </svg>
      );
    case "stats":
      return (
        <svg {...common}>
          <path d="M5 20V11" />
          <path d="M12 20V5" />
          <path d="M19 20v-6" />
        </svg>
      );
  }
}

const TABS: { tab: Tab; label: string }[] = [
  { tab: "home", label: "الرئيسية" },
  { tab: "play", label: "اللعب" },
  { tab: "puzzles", label: "الألغاز" },
  { tab: "stats", label: "إحصاءاتي" },
  { tab: "settings", label: "الإعدادات" },
];

export function App() {
  useEffect(() => {
    applyPrefs();
    // تحميل محرك Stockfish مسبقاً حتى تكون أول نقلة/تحليل سريعة
    const timer = setTimeout(() => void stockfishAvailable(), 1200);
    return () => clearTimeout(timer);
  }, []);
  const [view, setView] = useState<View>({ kind: "tab", tab: "home" });
  const [timeMinutes, setTimeMinutes] = useState(10);
  const [opponent, setOpponent] = useState<OpponentKind>("online");
  const go = (tab: Tab, opp?: OpponentKind) => {
    if (opp) setOpponent(opp);
    setView({ kind: "tab", tab });
  };
  const [openPuzzleId, setOpenPuzzleId] = useState<string | null>(null);
  const [sessionToken, setSessionTokenState] = useState<string | null>(() => loadSessionToken());
  const setSessionToken = (token: string | null) => {
    saveSessionToken(token);
    setSessionTokenState(token);
  };
  const stateQuery = useQuery({
    queryKey: ["state", sessionToken],
    queryFn: () => api.getState({ sessionToken: sessionToken ?? undefined }),
  });
  const data = stateQuery.data;
  const account = data?.account ?? null;
  // جلسة منتهية أو ملغاة: امسح التوكن المحفوظ
  useEffect(() => {
    if (sessionToken && data && !data.account) setSessionToken(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionToken, data]);

  const startQuickGame = () => {
    let difficulty: Difficulty = "medium";
    let playerColor: Color = "w";
    try {
      const saved = JSON.parse(localStorage.getItem("shatranj-setup") ?? "{}") as {
        difficulty?: Difficulty;
        playerColor?: Color;
      };
      if (saved.difficulty) difficulty = saved.difficulty;
      if (saved.playerColor) playerColor = saved.playerColor;
    } catch {
      // إعدادات افتراضية
    }
    setView({
      kind: "game",
      key: Date.now(),
      config: { timeMinutes, difficulty, playerColor },
    });
  };

  const activeTab: Tab = view.kind === "tab" ? view.tab : view.kind === "analysis" ? view.backTab : "play";
  const openSavedGame = (game: State["recentGames"][number], backTab: Tab) => {
    if (game.moves.length === 0) return;
    setView({
      kind: "analysis",
      moves: game.moves,
      playerColor: game.playerColor ?? "w",
      backTab,
    });
  };

  return (
    <div dir="rtl" className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* مساحة آمنة علوية للجوال ذي النتوء */}
      <div aria-hidden="true" style={{ height: "env(safe-area-inset-top, 0px)" }} />
      {view.kind === "analysis" ? (
        <Analysis
          movesUci={view.moves}
          orientation={view.playerColor}
          playerColor={view.playerColor}
          onClose={() => setView({ kind: "tab", tab: view.backTab })}
        />
      ) : view.kind === "game" ? (
        <GameVsComputer
          key={view.key}
          config={view.config}
          sessionToken={sessionToken}
          onExit={() => setView({ kind: "tab", tab: "home" })}
          onNewGame={() => setView({ kind: "tab", tab: "play" })}
        />
      ) : view.tab === "home" ? (
        <Home
          data={data}
          loading={stateQuery.isPending}
          timeMinutes={timeMinutes}
          setTimeMinutes={setTimeMinutes}
          onStart={startQuickGame}
          go={go}
          openPuzzle={(id) => {
            setOpenPuzzleId(id);
            setView({ kind: "tab", tab: "puzzles" });
          }}
          onAnalyze={(game) => openSavedGame(game, "home")}
          account={account}
        />
      ) : view.tab === "play" ? (
        <Play
          timeMinutes={timeMinutes}
          setTimeMinutes={setTimeMinutes}
          opponent={opponent}
          setOpponent={setOpponent}
          onStartComputer={(config) => setView({ kind: "game", key: Date.now(), config })}
          sessionToken={sessionToken}
          account={account}
          onAuth={setSessionToken}
        />
      ) : view.tab === "puzzles" ? (
        <PuzzlesSection
          solvedIds={data?.solvedPuzzleIds ?? []}
          puzzleRating={data?.profile.puzzleRating ?? 1005}
          openPuzzleId={openPuzzleId}
          onConsumeOpen={() => setOpenPuzzleId(null)}
          sessionToken={sessionToken}
        />
      ) : view.tab === "settings" ? (
        <Settings account={account} sessionToken={sessionToken} onSessionChange={setSessionToken} />
      ) : (
        <Stats
          data={data}
          onAnalyze={(game) => openSavedGame(game, "stats")}
          sessionToken={sessionToken}
          onSessionChange={setSessionToken}
        />
      )}

      <nav
        aria-label="التنقل الرئيسي"
        className="pointer-events-none fixed right-0 bottom-0 left-0 z-30 pb-safe"
      >
        <div className="liquid-nav pointer-events-auto mx-auto mb-3 grid w-[calc(100%-1.5rem)] max-w-xl grid-cols-5 gap-1 p-1.5">
          {TABS.map(({ tab, label }) => {
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setView({ kind: "tab", tab })}
                className={`nav-btn flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[13px] font-bold ${
                  active ? "nav-btn-active" : ""
                }`}
                style={active ? undefined : { color: "var(--dim)" }}
              >
                <NavIcon tab={tab} />
                {label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function TimeSelector({
  value,
  onChange,
}: {
  value: number;
  onChange: (minutes: number) => void;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="font-bold">⏱️ وقت المباراة لكل لاعب</p>
        <p className="text-sm font-semibold text-[var(--accent)]">{timeLabel(value)}</p>
      </div>
      <div className="grid grid-cols-5 gap-2" role="group" aria-label="اختيار وقت المباراة">
        {TIME_OPTIONS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => onChange(t)}
            aria-pressed={value === t}
            aria-label={timeLabel(t)}
            className={`btn-card px-1 py-2.5 font-bold ${value === t ? "chip-selected" : ""}`}
          >
            {arNum(t)}
            <span className="block text-xs font-semibold">دقيقة</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function RatingCard({
  label,
  value,
  icon,
  onClick,
}: {
  label: string;
  value: string;
  icon: string;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="text-3xl" aria-hidden="true">
        {icon}
      </span>
      <span className="mt-1 block text-2xl font-extrabold">{value}</span>
      <span className="block text-sm font-semibold text-[var(--dim)]">{label}</span>
    </>
  );
  const className = "glass-tile px-2 py-4 text-center";
  return onClick ? (
    <button type="button" onClick={onClick} className={className} aria-label={`${label} ${value}`}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

function Home({
  data,
  loading,
  timeMinutes,
  setTimeMinutes,
  onStart,
  go,
  openPuzzle,
  onAnalyze,
  account,
}: {
  data: State | undefined;
  account: Account | null;
  loading: boolean;
  timeMinutes: number;
  setTimeMinutes: (m: number) => void;
  onStart: () => void;
  go: (tab: Tab, opp?: OpponentKind) => void;
  openPuzzle: (id: string) => void;
  onAnalyze: (game: State["recentGames"][number]) => void;
}) {
  const profile = data?.profile;
  const now = useNow();
  const rotation = puzzleRotation(now);
  const featured = rotation.featured;
  const countdown = formatCountdown(rotation.nextChangeAt.getTime() - now.getTime());
  const solvedIds = data?.solvedPuzzleIds ?? [];
  const setSolvedCount = rotation.puzzles.filter((p) => solvedIds.includes(p.id)).length;

  return (
    <main className="screen-enter mx-auto w-full max-w-3xl px-4 pb-32">
      <header className="flex items-center justify-between py-4">
        <div className="flex items-center gap-2.5">
          <span className="avatar-disc" aria-hidden="true">
            <PawnMark size={26} />
          </span>
          <span dir="ltr" className="text-lg font-extrabold tracking-tight whitespace-nowrap sm:text-[22px]">
            checkmate<span className="text-[var(--accent)]">.net</span>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => go("settings")}
            className="btn-card flex items-center gap-1.5 px-2.5 py-2 text-sm font-bold sm:px-3 sm:text-base"
            aria-label={account ? `حسابي: ${account.username}` : "تسجيل الدخول أو إنشاء حساب"}
          >
            <span aria-hidden="true">👤</span>
            {account ? (
              <span dir="ltr" className="max-w-28 truncate">
                {account.username}
              </span>
            ) : (
              "دخول"
            )}
          </button>
          <button
            type="button"
            onClick={() => go("puzzles")}
            className="btn-card flex items-center gap-1.5 px-2.5 py-2 text-sm font-bold sm:px-3 sm:text-base"
            aria-label={`تقييم الألغاز ${profile ? arNum(profile.puzzleRating) : ""}`}
          >
            <span aria-hidden="true">🧩</span>
            {profile ? arNum(profile.puzzleRating) : "…"}
          </button>
        </div>
      </header>

      <section aria-label="بدء مباراة" className="glass-panel p-5">
        <h1 className="text-[28px] leading-tight font-extrabold">إلعب الآن ♟</h1>
        <p className="mt-1 mb-4 text-[var(--dim)]">اختر الوقت وابدأ مباراتك مباشرة</p>
        <TimeSelector value={timeMinutes} onChange={setTimeMinutes} />
        <button type="button" onClick={onStart} className="btn-green mt-4 w-full py-4 text-2xl">
          بدء المباراة
        </button>
        <p className="mt-2 text-center text-sm text-[var(--dim)]">
          ضد الكمبيوتر مباشرة، بالوقت الذي اخترته. وللأونلاين الحقيقي بمطابقة تلقائية
          وتقييم Elo اضغط «العب أونلاين».
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => go("play", "online")}
            className="btn-card px-2 py-3 text-base font-bold whitespace-nowrap sm:text-lg"
          >
            🌐 العب أونلاين
          </button>
          <button
            type="button"
            onClick={() => go("play", "computer")}
            className="btn-card px-2 py-3 text-base font-bold whitespace-nowrap sm:text-lg"
          >
            🤖 ضد الكمبيوتر
          </button>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => go("play", "computer")}
          className="glass-tile p-5 text-center"
        >
          <span className="block text-5xl" aria-hidden="true">
            ♞
          </span>
          <span className="mt-2 block text-lg font-bold">إلعب ضد الكمبيوتر</span>
          <span className="block text-sm text-[var(--dim)]">اختر الصعوبة واللون والوقت</span>
        </button>
        <button
          type="button"
          onClick={() => openPuzzle(featured.id)}
          className="glass-tile p-5 text-center"
        >
          <span className="block text-5xl" aria-hidden="true">
            🧩
          </span>
          <span className="mt-2 block text-lg font-bold">⭐ لغز الفترة</span>
          <span className="block text-sm text-[var(--dim)]">
            {featured.title}
            {solvedIds.includes(featured.id) ? " · حليته ✓" : ""}
          </span>
          <span className="block text-xs font-semibold text-[var(--dim)]">
            ألغاز جديدة بعد {countdown}
          </span>
        </button>
      </div>

      <button
        type="button"
        onClick={() => go("puzzles")}
        className="glass-amber mt-3 w-full p-5 text-right"
      >
        <span className="flex items-center justify-between gap-3">
          <span className="text-3xl font-extrabold text-white">الألغاز ♟</span>
          <span className="glass-chip px-5 py-2 text-lg font-extrabold">
            حل!
          </span>
        </span>
        <span className="progress-track mt-3 block h-3">
          <span
            className="progress-fill block"
            style={{ width: `${(setSolvedCount / PUZZLE_SET_SIZE) * 100}%` }}
          />
        </span>
        <span className="mt-2 block font-semibold text-white/90">
          حللت {arNum(setSolvedCount)} من {arNum(PUZZLE_SET_SIZE)} ألغاز هذه الفترة · تتجدد كل
          ١٢ ساعة، والجديدة بعد {countdown}
        </span>
      </button>

      <section aria-label="التقييمات" className="mt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-extrabold">التقييمات</h2>
          <button type="button" onClick={() => go("stats")} className="font-semibold text-[var(--dim)]">
            عرض الكل
          </button>
        </div>
        {loading || !profile ? (
          <p className="py-6 text-center text-[var(--dim)]">جاري تحميل تقييماتك…</p>
        ) : (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            <RatingCard label="سريع" value={arNum(profile.rapid)} icon="⏱️" onClick={() => go("stats")} />
            <RatingCard label="خاطف" value={arNum(profile.blitz)} icon="⚡" onClick={() => go("stats")} />
            <RatingCard label="طلقة" value={arNum(profile.bullet)} icon="🚀" onClick={() => go("stats")} />
            <RatingCard label="الألغاز" value={arNum(profile.puzzleRating)} icon="🧩" onClick={() => go("puzzles")} />
            <RatingCard label="كل الإحصاءات" value="عرض" icon="📊" onClick={() => go("stats")} />
          </div>
        )}
      </section>

      {data && data.recentGames.length > 0 && (
        <section aria-label="آخر المباريات" className="mt-6">
          <h2 className="mb-3 text-xl font-extrabold">آخر المباريات</h2>
          <ul className="space-y-2">
            {data.recentGames.slice(0, 5).map((game) => (
              <li key={game.id}>
                <button
                  type="button"
                  onClick={() => onAnalyze(game)}
                  disabled={game.moves.length === 0}
                  aria-label={
                    game.moves.length > 0
                      ? `تحليل مباراة: ${game.detail}`
                      : `مباراة بدون نقلات محفوظة: ${game.detail}`
                  }
                  className="glass-row flex w-full items-center gap-3 px-4 py-3 text-right disabled:opacity-70"
                >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-extrabold"
                  style={{
                    background:
                      game.result === "win"
                        ? "var(--accent)"
                        : game.result === "loss"
                          ? "var(--danger)"
                          : "#8a7a66",
                    color: game.result === "win" ? "var(--on-accent)" : "#fff",
                  }}
                  aria-label={game.result === "win" ? "فوز" : game.result === "loss" ? "خسارة" : "تعادل"}
                >
                  {game.result === "win" ? "✓" : game.result === "loss" ? "✕" : "="}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{game.detail}</span>
                  <span className="block text-sm text-[var(--dim)]">
                    {arNum(game.movesCount)} نقلة ·{" "}
                    {new Date(game.createdAt).toLocaleDateString("ar-SA", {
                      day: "numeric",
                      month: "long",
                    })}
                  </span>
                </span>
                {game.ratingDelta !== 0 && (
                  <span
                    className="font-extrabold"
                    style={{ color: game.ratingDelta > 0 ? "var(--accent)" : "var(--danger)" }}
                  >
                    {arSigned(game.ratingDelta)}
                  </span>
                )}
                {game.moves.length > 0 && (
                  <span className="glass-chip shrink-0 px-3 py-1 text-xs font-extrabold">تحليل 🔍</span>
                )}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-[var(--dim)]">اضغط أي مباراة محفوظة نقلاتها لفتح تحليلها، حتى بعد إغلاق الصفحة.</p>
        </section>
      )}
    </main>
  );
}

const OPPONENTS: { kind: OpponentKind; label: string; hint: string }[] = [
  { kind: "online", label: "🌐 أونلاين حقيقي", hint: "مطابقة تلقائية مصنفة" },
  { kind: "computer", label: "🤖 ضد الكمبيوتر", hint: "ثلاث صعوبات" },
  { kind: "friend", label: "👥 ضد صديق", hint: "مباراة ودية برمز" },
];

/** قسم اللعب الموحد: الوقت ونوع الخصم من شاشة واحدة. */
function Play({
  timeMinutes,
  setTimeMinutes,
  opponent,
  setOpponent,
  onStartComputer,
  sessionToken,
  account,
  onAuth,
}: {
  timeMinutes: number;
  setTimeMinutes: (m: number) => void;
  opponent: OpponentKind;
  setOpponent: (o: OpponentKind) => void;
  onStartComputer: (config: ComputerGameConfig) => void;
  sessionToken: string | null;
  account: Account | null;
  onAuth: (token: string) => void;
}) {
  const [matchActive, setMatchActive] = useState(false);
  return (
    <main className="screen-enter mx-auto w-full max-w-2xl px-4 pb-32">
      <h2 className="py-4 text-2xl font-extrabold">اللعب ♟</h2>
      {!matchActive && (
      <section className="glass-panel mb-4 p-5" aria-label="إعداد المباراة">
        <TimeSelector value={timeMinutes} onChange={setTimeMinutes} />
        <p className="mt-5 mb-2 font-bold">⚔️ نوع الخصم</p>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="نوع الخصم">
          {OPPONENTS.map(({ kind, label, hint }) => (
            <button
              key={kind}
              type="button"
              onClick={() => setOpponent(kind)}
              aria-pressed={opponent === kind}
              className={`btn-card px-1 py-3 font-bold ${opponent === kind ? "chip-selected" : ""}`}
            >
              <span className="block text-[15px] leading-tight">{label}</span>
              <span className="mt-0.5 block text-xs font-semibold opacity-80">{hint}</span>
            </button>
          ))}
        </div>
      </section>
      )}

      {opponent === "computer" ? (
        <ComputerSetup timeMinutes={timeMinutes} onStart={onStartComputer} />
      ) : (
        <Online
          mode={opponent}
          timeMinutes={timeMinutes}
          onMatchActive={setMatchActive}
          sessionToken={sessionToken}
          account={account}
          onAuth={onAuth}
        />
      )}
    </main>
  );
}

function ComputerSetup({
  timeMinutes,
  onStart,
}: {
  timeMinutes: number;
  onStart: (config: ComputerGameConfig) => void;
}) {
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [colorChoice, setColorChoice] = useState<"w" | "b" | "random">("w");
  const [engineOk, setEngineOk] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void stockfishAvailable().then((ok) => {
      if (alive) setEngineOk(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("shatranj-setup") ?? "{}") as {
        difficulty?: Difficulty;
      };
      if (saved.difficulty) setDifficulty(saved.difficulty);
    } catch {
      // تجاهل
    }
  }, []);

  const start = () => {
    const playerColor: Color =
      colorChoice === "random" ? (Math.random() < 0.5 ? "w" : "b") : colorChoice;
    try {
      localStorage.setItem(
        "shatranj-setup",
        JSON.stringify({ difficulty, playerColor }),
      );
    } catch {
      // تجاهل
    }
    onStart({ timeMinutes, difficulty, playerColor });
  };

  return (
    <section className="glass-panel p-5" aria-label="مباراة ضد الكمبيوتر">
      <h3 className="text-lg font-extrabold">🤖 ضد الكمبيوتر</h3>
      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
        {engineOk === null
          ? "جاري تحميل محرك الكمبيوتر…"
          : engineOk
            ? "الخصم محرك Stockfish 11 الحقيقي، وقوته حسب الصعوبة المختارة."
            : "تعذر تحميل Stockfish هنا، فالخصم هو المحرك المدمج."}{" "}
        الوقت {timeLabel(timeMinutes)} لكل لاعب.
      </p>
      <p className="mt-5 mb-2 font-bold">🎚️ صعوبة الكمبيوتر</p>
      <div className="grid grid-cols-3 gap-2">
        {(Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => (
          <button
            key={d}
            type="button"
            onClick={() => setDifficulty(d)}
            aria-pressed={difficulty === d}
            className={`btn-card px-2 py-3 font-bold ${difficulty === d ? "chip-selected" : ""}`}
          >
            {DIFFICULTY_LABEL[d]}
            <span className="block text-xs font-semibold opacity-80">
              تقييمه {arNum(DIFFICULTY_RATING[d])}
            </span>
          </button>
        ))}
      </div>

      <p className="mt-6 mb-2 font-bold">🎨 لونك</p>
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            ["w", "الأبيض ♔"],
            ["random", "عشوائي"],
            ["b", "الأسود ♚"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setColorChoice(value)}
            aria-pressed={colorChoice === value}
            className={`btn-card px-2 py-3 font-bold ${colorChoice === value ? "chip-selected" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>

      <button type="button" onClick={start} className="btn-green mt-6 w-full py-4 text-2xl">
        بدء المباراة
      </button>
      <p className="mt-2 text-center text-sm text-[var(--dim)]">
        الفوز والخسارة يحرّكان تقييمك حسب وقت المباراة
      </p>
    </section>
  );
}

function Stats({
  data,
  onAnalyze,
  sessionToken,
  onSessionChange,
}: {
  data: State | undefined;
  onAnalyze: (game: State["recentGames"][number]) => void;
  sessionToken: string | null;
  onSessionChange: (token: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [confirmReset, setConfirmReset] = useState(false);
  const reset = useMutation({
    mutationFn: () => api.resetStats({ sessionToken: sessionToken ?? "", confirm: true }),
    onSuccess: () => {
      setConfirmReset(false);
      queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: () => {},
  });

  if (!data) {
    return <p className="py-16 text-center text-[var(--dim)]">جاري تحميل إحصاءاتك…</p>;
  }
  const { profile, recentGames, solvedPuzzleIds } = data;
  const total = profile.wins + profile.losses + profile.draws;
  const winRate = total > 0 ? Math.round((profile.wins / total) * 100) : null;

  return (
    <main className="screen-enter mx-auto w-full max-w-3xl px-4 pb-32">
      <h2 className="py-4 text-2xl font-extrabold">إحصاءاتي 📊</h2>
      <div className="mb-4 space-y-4">
        {data.account && sessionToken ? (
          <AccountCard
            account={data.account}
            sessionToken={sessionToken}
            onSessionChange={onSessionChange}
          />
        ) : (
          <AuthPanel onAuth={onSessionChange} />
        )}
        <PublicProfileLookup />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <RatingCard label="سريع" value={arNum(profile.rapid)} icon="⏱️" />
        <RatingCard label="خاطف" value={arNum(profile.blitz)} icon="⚡" />
        <RatingCard label="طلقة" value={arNum(profile.bullet)} icon="🚀" />
        <RatingCard label="الألغاز" value={arNum(profile.puzzleRating)} icon="🧩" />
      </div>

      <section className="mt-4 glass-panel p-5">
        <h3 className="mb-3 font-bold">سجل المباريات</h3>
        <div className="grid grid-cols-4 gap-2 text-center">
          <div>
            <p className="text-2xl font-extrabold text-[var(--accent)]">{arNum(profile.wins)}</p>
            <p className="text-sm text-[var(--dim)]">فوز</p>
          </div>
          <div>
            <p className="text-2xl font-extrabold text-[var(--danger)]">{arNum(profile.losses)}</p>
            <p className="text-sm text-[var(--dim)]">خسارة</p>
          </div>
          <div>
            <p className="text-2xl font-extrabold">{arNum(profile.draws)}</p>
            <p className="text-sm text-[var(--dim)]">تعادل</p>
          </div>
          <div>
            <p className="text-2xl font-extrabold">
              {winRate === null ? "—" : `${arNum(winRate)}٪`}
            </p>
            <p className="text-sm text-[var(--dim)]">نسبة الفوز</p>
          </div>
        </div>
        <p className="mt-4 text-[var(--dim)]">
          الألغاز المحلولة: {arNum(solvedPuzzleIds.length)} من {arNum(PUZZLES.length)}
        </p>
      </section>

      <section className="mt-4">
        <h3 className="mb-3 font-bold">آخر المباريات</h3>
        {recentGames.length === 0 ? (
          <p className="glass-panel p-6 text-center text-[var(--dim)]">
            ما لعبت مباريات بعد. ابدأ أول مباراة من الرئيسية.
          </p>
        ) : (
          <ul className="space-y-2">
            {recentGames.map((game) => (
              <li key={game.id}>
                <button
                  type="button"
                  onClick={() => onAnalyze(game)}
                  disabled={game.moves.length === 0}
                  aria-label={
                    game.moves.length > 0
                      ? `تحليل مباراة: ${game.detail}`
                      : `مباراة بدون نقلات محفوظة: ${game.detail}`
                  }
                  className="glass-row flex w-full items-center gap-3 px-4 py-3 text-right disabled:opacity-70"
                >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-extrabold"
                  style={{
                    background:
                      game.result === "win"
                        ? "var(--accent)"
                        : game.result === "loss"
                          ? "var(--danger)"
                          : "#8a7a66",
                    color: game.result === "win" ? "var(--on-accent)" : "#fff",
                  }}
                >
                  {game.result === "win" ? "✓" : game.result === "loss" ? "✕" : "="}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{game.detail}</span>
                  <span className="block text-sm text-[var(--dim)]">
                    {game.mode === "online" ? "أونلاين" : "ضد الكمبيوتر"} · {arNum(game.movesCount)}{" "}
                    نقلة ·{" "}
                    {new Date(game.createdAt).toLocaleString("ar-SA", {
                      day: "numeric",
                      month: "long",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </span>
                {game.ratingDelta !== 0 && (
                  <span
                    className="font-extrabold"
                    style={{ color: game.ratingDelta > 0 ? "var(--accent)" : "var(--danger)" }}
                  >
                    {arSigned(game.ratingDelta)}
                  </span>
                )}
                {game.moves.length > 0 && (
                  <span className="glass-chip shrink-0 px-3 py-1 text-xs font-extrabold">تحليل 🔍</span>
                )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.isOwner && (
        <section className="mt-8 glass-panel p-5">
          <h3 className="font-bold">تصفير الملف المشترك (صاحب الموقع)</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">
            يرجع تقييمات الملف الذي يراه الضيوف لنقطة البداية ويمسح سجله وألغازة. حسابك الشخصي لا يتأثر.
          </p>
          {confirmReset ? (
            <ConfirmDialog
              title="تصفّر كل شيء؟"
              body="ترجع التقييمات لنقطة البداية (سريع وخاطف وطلقة ١٠٠، ألغاز ١٠٠٥) وينمسح سجل المباريات ونقلاتها والألغاز المحلولة نهائياً. ما فيه تراجع."
              confirmLabel="نعم، صفّر كل شيء"
              pending={reset.isPending}
              onCancel={() => setConfirmReset(false)}
              onConfirm={() => reset.mutate()}
            />
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="btn-card mt-3 px-5 py-2.5 font-bold"
            >
              تصفير
            </button>
          )}
        </section>
      )}
    </main>
  );
}
