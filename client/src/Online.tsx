import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSpaceViewer } from "@hatch/space-sdk/client";
import {
  gameStatus,
  inCheck,
  kingSquare,
  legalMoves,
  moveToUci,
  opposite,
  parseFen,
  type Color,
  type Move,
  type PieceType,
} from "../../server/src/chess";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();
import { Board, CapturedRow, ConfirmDialog, MoveList, PromotionPicker } from "./Board";
import { Analysis } from "./Analysis";
import { arNum, arSigned, buzz, categoryLabel, formatClock, formatCountdown, getPrefs, playTone, timeLabel } from "./lib";
import { AuthPanel, type Account } from "./Account";

type Match = ApiResponse<typeof api, "getOnlineMatch">["match"];

const LAST_KEY = "shatranj-online-last";

function loadLast(): { code: string; token: string } | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: string; token?: string };
    return parsed.code && parsed.token ? { code: parsed.code, token: parsed.token } : null;
  } catch {
    return null;
  }
}

function saveLast(code: string, token: string) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ code, token }));
  } catch {
    // التخزين المحلي غير متاح، المباراة تعمل بدون حفظ
  }
}

export function Online({
  mode,
  timeMinutes,
  onMatchActive,
  sessionToken,
  account,
  onAuth,
}: {
  mode: "online" | "friend";
  timeMinutes: number;
  onMatchActive?: (active: boolean) => void;
  sessionToken: string | null;
  account: Account | null;
  onAuth: (token: string) => void;
}) {
  useSpaceViewer(); // يفعّل تحديث الصفحة عند تغير بيانات المساحة
  const queryClient = useQueryClient();
  const [session, setSession] = useState<{ code: string; token: string } | null>(() => loadLast());
  const [colorChoice, setColorChoice] = useState<"w" | "b" | "random">("random");
  const [joinCode, setJoinCode] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState<"code" | "invite" | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [promotionMoves, setPromotionMoves] = useState<Move[] | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [searching, setSearching] = useState(false);
  const [searchStartedAt, setSearchStartedAt] = useState<number | null>(null);
  const last = useMemo(loadLast, []);
  const recordedRef = useRef<string | null>(null);
  const claimedRef = useRef<string | null>(null);

  useEffect(() => {
    onMatchActive?.(session !== null);
    return () => onMatchActive?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const matchQuery = useQuery({
    queryKey: ["online-match", session?.code, session?.token],
    queryFn: () => api.getOnlineMatch({ code: session!.code, token: session!.token }),
    enabled: session !== null,
    refetchInterval: (query) =>
      query.state.data?.match.status === "finished" ? false : 2000,
  });
  const match: Match | undefined = matchQuery.data?.match;

  const setMatchData = (m: Match) => {
    if (!session) return;
    queryClient.setQueryData(["online-match", session.code, session.token], { match: m });
  };

  const create = useMutation({
    mutationFn: () =>
      api.createOnlineMatch({
        timeMinutes: timeMinutes as 1 | 3 | 5 | 10 | 30,
        color: colorChoice,
        sessionToken: sessionToken ?? undefined,
      }),
    onSuccess: ({ match: m, token }) => {
      saveLast(m.code, token);
      setSession({ code: m.code, token });
      setError("");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر إنشاء المباراة."),
  });

  const join = useMutation({
    mutationFn: (code: string) =>
      api.joinOnlineMatch({ code, sessionToken: sessionToken ?? undefined }),
    onSuccess: ({ match: m, token }) => {
      saveLast(m.code, token);
      setSession({ code: m.code, token });
      setError("");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر الانضمام."),
  });

  const findMatch = useMutation({
    mutationFn: () =>
      api.findMatch({
        sessionToken: sessionToken!,
        timeMinutes: timeMinutes as 1 | 3 | 5 | 10 | 30,
      }),
    onSuccess: ({ queue }) => {
      setError("");
      if (queue.status === "matched" && queue.matchCode && queue.matchToken) {
        saveLast(queue.matchCode, queue.matchToken);
        setSession({ code: queue.matchCode, token: queue.matchToken });
        setSearching(false);
        buzz([20, 60, 20]);
        playTone("check");
      } else {
        setSearching(true);
        setSearchStartedAt(Date.now() - queue.waitedMs);
      }
    },
    onError: (e) => {
      setSearching(false);
      setError(e instanceof Error ? e.message : "تعذر بدء البحث عن خصم.");
    },
  });

  const cancelSearch = useMutation({
    mutationFn: () => api.cancelSearch({ sessionToken: sessionToken! }),
    onSuccess: () => {
      setSearching(false);
      setSearchStartedAt(null);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر إلغاء البحث."),
  });

  const queueQuery = useQuery({
    queryKey: ["matchmaking-queue", sessionToken],
    queryFn: () => api.queueStatus({ sessionToken: sessionToken! }),
    enabled: searching && sessionToken !== null && session === null,
    refetchInterval: 1500,
  });
  const queue = queueQuery.data?.queue;

  useEffect(() => {
    if (!queue) return;
    if (queue.status === "matched" && queue.matchCode && queue.matchToken) {
      saveLast(queue.matchCode, queue.matchToken);
      setSession({ code: queue.matchCode, token: queue.matchToken });
      setSearching(false);
      buzz([20, 60, 20]);
      playTone("check");
    } else if (queue.status === "idle" && searching) {
      setSearching(false);
      setSearchStartedAt(null);
    }
  }, [queue, searching]);

  // استعادة بحث أو مباراة مطابقة جارية عند فتح القسم
  const resumedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!account || !sessionToken || session) return;
    if (resumedRef.current === account.id) return;
    resumedRef.current = account.id;
    api
      .queueStatus({ sessionToken })
      .then(({ queue: q }) => {
        if (q.status === "matched" && q.matchCode && q.matchToken) {
          saveLast(q.matchCode, q.matchToken);
          setSession({ code: q.matchCode, token: q.matchToken });
        } else if (q.status === "searching") {
          setSearchStartedAt(Date.now() - q.waitedMs);
          setSearching(true);
        }
      })
      .catch(() => {});
  }, [account, sessionToken, session]);

  const moveMutation = useMutation({
    mutationFn: (uci: string) =>
      api.onlineMove({
        code: session!.code,
        token: session!.token,
        uci,
        expectedMoveSeq: matchQuery.data?.match.moveSeq,
      }),
    onSuccess: ({ match: m }) => { setMatchData(m); playTone("move"); },
    onError: (e) => {
      setError(e instanceof Error ? e.message : "تعذرت النقلة.");
      matchQuery.refetch();
    },
  });

  const resign = useMutation({
    mutationFn: () => api.onlineResign({ code: session!.code, token: session!.token }),
    onSuccess: ({ match: m }) => setMatchData(m),
    onError: () => {},
  });

  const cancel = useMutation({
    mutationFn: () => api.onlineCancel({ code: session!.code, token: session!.token }),
    onSuccess: ({ match: m }) => setMatchData(m),
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر الإلغاء."),
  });

  const draw = useMutation({
    mutationFn: (action: "offer" | "accept" | "decline") =>
      api.onlineDraw({ code: session!.code, token: session!.token, action }),
    onSuccess: ({ match: m }) => setMatchData(m),
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر طلب التعادل."),
  });

  const claim = useMutation({
    mutationFn: () => api.onlineClaimTimeout({ code: session!.code, token: session!.token }),
    onSuccess: ({ match: m }) => setMatchData(m),
    onError: () => {},
  });

  const claimAbsence = useMutation({
    mutationFn: () => api.onlineClaimAbsence({ code: session!.code, token: session!.token }),
    onSuccess: ({ match: m }) => setMatchData(m),
    onError: (e) => setError(e instanceof Error ? e.message : "تعذر حسم الغياب."),
  });

  const rematch = useMutation({
    mutationFn: () => api.onlineRematch({ code: session!.code, token: session!.token }),
    onSuccess: ({ match: m }) => {
      setMatchData(m);
      setConfirmResign(false);
      recordedRef.current = null;
      claimedRef.current = null;
    },
    onError: (e) => setError(e instanceof Error ? e.message : "تعذرت إعادة المباراة."),
  });

  // ساعة حية للعرض
  useEffect(() => {
    if (!searching && (!match || (match.status !== "active" && match.status !== "waiting"))) return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [match, searching]);

  const state = useMemo(() => (match ? parseFen(match.fen) : null), [match]);
  const myColor: Color | null = match?.yourColor ?? null;

  const remaining = (color: Color): number => {
    if (!match) return 0;
    const stored = color === "w" ? match.whiteMs : match.blackMs;
    if (match.status !== "active" || match.turn !== color) return stored;
    return Math.max(0, stored - (now - match.lastMoveAt));
  };

  // مطالبة تلقائية عند انتهاء وقت الخصم
  useEffect(() => {
    if (!match || !session || !myColor || match.status !== "active") return;
    if (match.turn === myColor) return;
    if (remaining(match.turn) > 0) return;
    const key = `${match.code}-${match.moves.length}`;
    if (claimedRef.current === key) return;
    claimedRef.current = key;
    claim.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match, now, myColor, session]);

  const prevStatusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!match) return;
    if (prevStatusRef.current === "waiting" && match.status === "active") {
      buzz([20, 60, 20]);
      playTone("check");
    }
    prevStatusRef.current = match.status;
  }, [match]);

  // تسجيل النتيجة في سجل صاحب المساحة
  useEffect(() => {
    if (!match || !session || match.status !== "finished") return;
    const key = `${match.code}-${match.moves.length}-${match.winner}`;
    if (recordedRef.current === key) return;
    recordedRef.current = key;
    api
      .recordOnlineResult({ code: session.code, token: session.token })
      .then(() => queryClient.invalidateQueries({ queryKey: ["state"] }))
      .catch(() => {});
  }, [match, session, queryClient]);

  if (showAnalysis && match && myColor) {
    return (
      <Analysis
        movesUci={match.moves}
        orientation={myColor}
        playerColor={myColor}
        onClose={() => setShowAnalysis(false)}
      />
    );
  }

  if (!session) {
    const myRating = account
      ? timeMinutes <= 1
        ? account.bullet
        : timeMinutes <= 5
          ? account.blitz
          : account.rapid
      : null;
    const waitedSeconds = searchStartedAt ? Math.max(0, Math.floor((now - searchStartedAt) / 1000)) : 0;
    const waitedLabel = `${arNum(Math.floor(waitedSeconds / 60))}:${String(waitedSeconds % 60).padStart(2, "0").replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)] ?? d)}`;
    return (
      <div>
        {mode === "online" && (
        <section className="glass-panel p-5" aria-label="المطابقة التلقائية">
          <h3 className="text-xl font-extrabold">⚔️ مباراة مصنفة ضد لاعب حقيقي</h3>
          <p className="mt-1 mb-4 text-[var(--dim)]">
            اضغط «العب أونلاين» ونقرنك تلقائياً بلاعب يبحث الآن بنفس الوقت وقريب من
            تقييمك. الفوز والخسارة يحرّكان Elo حسابك.
          </p>
          {!account || !sessionToken ? (
            <AuthPanel
              onAuth={onAuth}
              intro="المطابقة الأونلاين تحتاج حساباً: أنشئ حسابك (يبدأ Elo من ١٠٠) أو سجل دخولك، وبعدها اضغط العب أونلاين."
            />
          ) : searching ? (
            <div className="text-center" role="status" aria-label="جاري البحث عن خصم">
              <p className="text-5xl" aria-hidden="true">
                ♞
              </p>
              <p className="mt-2 text-xl font-extrabold">جاري البحث عن خصم…</p>
              <p className="mt-1 font-semibold text-[var(--dim)]">
                {categoryLabel(timeMinutes)} · {timeLabel(timeMinutes)} · تقييمك{" "}
                {myRating !== null ? arNum(myRating) : "—"}
              </p>
              <p dir="ltr" className="mt-2 font-mono text-3xl font-extrabold tabular-nums" aria-label={`مدة الانتظار ${waitedLabel}`}>
                {waitedLabel}
              </p>
              <p className="mt-2 text-sm text-[var(--dim)]">
                {queue
                  ? `يبحث الآن ${arNum(queue.searchingCount)} لاعب · نطاق التقييم ±${arNum(queue.window)} ويتسع مع الانتظار`
                  : "يتصل بالطابور…"}
              </p>
              <p className="mt-1 text-sm text-[var(--dim)]">
                إن ما كان فيه لاعب ثانٍ يبحث بنفس الوقت، بيطول الانتظار. خلك في الصفحة
                وبيبدأ اللعب فور ما يظهر خصم.
              </p>
              <button
                type="button"
                onClick={() => cancelSearch.mutate()}
                disabled={cancelSearch.isPending}
                className="btn-card mt-4 px-8 py-3 text-lg font-bold"
              >
                {cancelSearch.isPending ? "جاري الإلغاء…" : "إلغاء البحث"}
              </button>
            </div>
          ) : (
            <>
              <p className="mb-3 font-semibold text-[var(--dim)]">
                {categoryLabel(timeMinutes)} · {timeLabel(timeMinutes)} لكل لاعب · تقييمك:{" "}
                <span className="font-extrabold text-[var(--text)]">
                  {myRating !== null ? arNum(myRating) : "—"}
                </span>
              </p>
              <button
                type="button"
                onClick={() => findMatch.mutate()}
                disabled={findMatch.isPending}
                className="btn-green w-full py-4 text-2xl"
              >
                {findMatch.isPending ? "جاري الدخول للطابور…" : "العب أونلاين ⚔️"}
              </button>
              <p className="mt-2 text-center text-sm text-[var(--dim)]">
                أهلاً <span dir="ltr" className="font-bold">{account.username}</span> ·
                المطابقة حسب الوقت أولاً ثم قرب التقييم، والألوان عشوائية من الخادم.
              </p>
            </>
          )}
        </section>
        )}

        {last && (
          <div className="mt-4 flex items-center justify-between gap-3 glass-panel p-4">
            <p className="font-semibold">
              عندك مباراة سابقة برمز{" "}
              <span dir="ltr" className="font-extrabold tracking-widest">
                {last.code}
              </span>
            </p>
            <button type="button" className="btn-green px-4 py-2" onClick={() => setSession(last)}>
              أكملها
            </button>
          </div>
        )}

        {mode === "friend" && (
          <>
        <section className="glass-panel p-5" aria-label="مباراة ضد صديق برمز">
          <h3 className="text-lg font-extrabold">👥 مباراة ودية ضد صديق برمز</h3>
          <p className="mt-1 mb-4 text-sm text-[var(--dim)]">
            مباراة غير مصنفة بـ{timeLabel(timeMinutes)} لكل لاعب: أنشئ مباراة وشارك
            رمزها، أو ادخل رمزاً وصلك. ما تحتاج حساباً لهذا الخيار.
          </p>
          <h4 className="mb-3 text-lg font-bold">✨ مباراة صديق جديدة</h4>
          <p className="mb-2 font-semibold text-[var(--dim)]">لونك</p>
          <div className="mb-5 grid grid-cols-3 gap-2">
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
                className={`btn-card px-2 py-2.5 font-bold ${colorChoice === value ? "chip-selected" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => create.mutate()}
            disabled={create.isPending}
            className="btn-green w-full py-3.5 text-xl"
          >
            {create.isPending ? "جاري الإنشاء…" : "أنشئ المباراة واحصل على الرمز"}
          </button>
        </section>

        <section className="mt-4 glass-panel p-5">
          <h4 className="mb-3 text-lg font-bold">🔑 الانضمام برمز</h4>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (joinCode.trim().length >= 4) join.mutate(joinCode.trim().toUpperCase());
              else setError("ادخل رمز المباراة كما وصلك من صديقك.");
            }}
            className="flex gap-2"
          >
            <input
              aria-label="رمز المباراة"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="رمز المباراة"
              dir="ltr"
              {...FIELDS.joinOnlineMatch.code}
              className="glass-input min-w-0 flex-1 px-4 py-3 text-center text-lg font-extrabold tracking-[0.3em] uppercase placeholder:text-sm placeholder:tracking-normal placeholder:text-[var(--dim)]"
            />
            <button type="submit" disabled={join.isPending} className="btn-green px-6 py-3 text-lg">
              انضم
            </button>
          </form>
        </section>
          </>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-[var(--danger)]/20 px-4 py-3 font-semibold text-red-200">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (matchQuery.isPending || !match || !state) {
    return (
      <div className="screen-enter mx-auto w-full max-w-2xl px-4 py-16 text-center">
        <p className="text-lg font-semibold">جاري تحميل المباراة…</p>
        {matchQuery.isError && (
          <>
            <p role="alert" className="mt-3 text-red-300">
              {matchQuery.error instanceof Error ? matchQuery.error.message : "تعذر تحميل المباراة."}
            </p>
            <button type="button" onClick={() => setSession(null)} className="btn-card mt-4 px-5 py-2.5 font-bold">
              رجوع
            </button>
          </>
        )}
      </div>
    );
  }

  const orientation: Color = myColor ?? "w";
  const opponentColor = opposite(orientation);
  const myTurn = match.status === "active" && myColor !== null && match.turn === myColor;
  const legal = myTurn ? legalMoves(state) : [];
  const targets = selected === null ? [] : legal.filter((m) => m.from === selected);
  const lastUci = match.moves[match.moves.length - 1];
  const status = gameStatus(state);
  const checkSq = inCheck(state, state.turn) ? kingSquare(state, state.turn) : null;

  const onSquare = (square: number) => {
    if (!myTurn || moveMutation.isPending) return;
    if (selected !== null) {
      const options = targets.filter((m) => m.to === square);
      if (options.length > 1) {
        if (getPrefs().autoQueen) {
          const queen = options.find((m) => m.promotion === "q") ?? options[0]!;
          setSelected(null);
          setError("");
          moveMutation.mutate(moveToUci(queen));
          return;
        }
        setPromotionMoves(options);
        return;
      }
      if (options.length === 1) {
        setSelected(null);
        setError("");
        moveMutation.mutate(moveToUci(options[0]!));
        return;
      }
    }
    const piece = state.board[square];
    if (piece && piece.color === myColor) setSelected(square === selected ? null : square);
    else setSelected(null);
  };

  const copyText = async (kind: "code" | "invite") => {
    const text =
      kind === "code"
        ? match.code
        : `تعال نلعب شطرنج في checkmate.net ♟\nافتح المساحة، ادخل قسم «أونلاين» واكتب رمز المباراة: ${match.code}\nالوقت: ${timeLabel(match.timeMinutes)} لكل لاعب. الدعوة صالحة ٣٠ دقيقة.`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("انسخ الرمز يدوياً: " + match.code);
    }
  };

  const leaveSession = () => {
    try {
      localStorage.removeItem(LAST_KEY);
    } catch {
      // تجاهل
    }
    setSession(null);
    setConfirmResign(false);
    setConfirmCancel(false);
  };

  const resultTitle = (): string => {
    if (match.status === "cancelled") return match.endReason ?? "أُلغيت المباراة";
    if (match.status === "waiting") return "بانتظار صديقك ينضم…";
    if (match.status === "active") {
      if (myTurn) return inCheck(state, orientation) ? "كش! دورك" : "دورك";
      return match.kind === "matchmaking" ? "دور خصمك…" : "دور صديقك…";
    }
    if (match.winner === "draw") return "انتهت بالتعادل";
    return match.winner === myColor ? "فزت!" : "خسرت";
  };

  const playerRow = (color: Color) => {
    const isMe = color === myColor;
    const active = match.status === "active" && match.turn === color;
    const ms = remaining(color);
    return (
      <div
        className={`player-row flex items-center justify-between gap-3 px-3 py-2 ${
          active ? "player-row-active" : ""
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="avatar-disc" aria-hidden="true">
            {isMe ? "♟" : "👤"}
          </span>
          <div className="min-w-0">
            <p className="truncate font-bold">
              {(() => {
                const name = color === "w" ? match.whiteUsername : match.blackUsername;
                const rating = color === "w" ? match.whiteRating : match.blackRating;
                const label = name ?? (isMe ? "أنت" : match.kind === "matchmaking" ? "خصمك" : "صديقك");
                return (
                  <>
                    <span dir={name ? "ltr" : undefined}>{label}</span>
                    {isMe && name ? <span className="text-sm text-[var(--dim)]"> (أنت)</span> : null}
                    {rating !== null && (
                      <span className="mr-1.5 text-sm font-extrabold text-[var(--accent)]">
                        {arNum(rating)}
                      </span>
                    )}
                  </>
                );
              })()}
              <span className="mr-2 text-sm font-semibold text-[var(--dim)]">
                {color === "w" ? "الأبيض" : "الأسود"}
              </span>
              {active && <span className="mr-1.5 text-sm font-bold text-[var(--accent)]" aria-label="يلعب الآن">● دورُه</span>}
              {!isMe && match.guestJoined && (
                <span
                  className="mr-2 text-xs font-bold"
                  style={{ color: match.opponentOnline ? "#7fc97f" : "var(--dim)" }}
                  aria-label={match.opponentOnline ? "خصمك متصل الآن" : "خصمك غير متصل حالياً"}
                >
                  {match.opponentOnline ? "● متصل" : "○ غير متصل"}
                </span>
              )}
            </p>
            <CapturedRow state={state} byColor={color} />
          </div>
        </div>
        <div
          dir="ltr"
          className={`clock shrink-0 px-3.5 py-1.5 font-mono text-[22px] font-bold tabular-nums ${
            active ? "clock-active" : ""
          } ${ms < 20000 && match.status === "active" ? "clock-low" : ""}`}
          aria-label={`الوقت المتبقي ${formatClock(ms)}`}
        >
          {formatClock(ms)}
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="flex items-center justify-between py-3">
        <p className="font-semibold text-[var(--dim)]">
          {match.kind === "matchmaking" ? "أونلاين مصنفة ⚔️" : "ضد صديق"} ·{" "}
          {categoryLabel(match.timeMinutes)} · {timeLabel(match.timeMinutes)}
        </p>
        <button type="button" onClick={leaveSession} className="btn-card px-4 py-2 font-semibold">
          خروج
        </button>
      </div>

      {match.status === "waiting" && (
        <div className="glass-amber pop-in mb-4 p-5 text-center">
          <p className="font-semibold text-white/85">رمز المباراة، أرسله لصديقك:</p>
          <p dir="ltr" className="my-2 text-4xl font-extrabold tracking-[0.35em]">
            {match.code}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => copyText("invite")} className="btn-green px-6 py-2.5 text-lg">
              {copied === "invite" ? "اننسخت الدعوة ✓" : "انسخ نص الدعوة"}
            </button>
            <button type="button" onClick={() => copyText("code")} className="btn-card px-5 py-2.5 font-bold">
              {copied === "code" ? "اننسخ ✓" : "انسخ الرمز فقط"}
            </button>
          </div>
          <p className="mt-3 text-sm text-white/85">
            صديقك يفتح checkmate.net من جهازه، يدخل قسم «أونلاين» ويكتب الرمز. تبدأ الساعة
            أول ما ينضم. لونك: {myColor === "w" ? "الأبيض" : "الأسود"}.
            {match.expiresAt !== null && (
              <> تنتهي صلاحية الدعوة بعد {formatCountdown(match.expiresAt - now)} إن لم ينضم.</>
            )}
          </p>
        </div>
      )}

      {playerRow(opponentColor)}
      <Board
        state={state}
        orientation={orientation}
        selected={selected}
        legalTargets={getPrefs().showLegalMoves ? targets : []}
        lastMove={
          lastUci
            ? {
                from: (8 - Number(lastUci[1])) * 8 + "abcdefgh".indexOf(lastUci[0] ?? "a"),
                to: (8 - Number(lastUci[3])) * 8 + "abcdefgh".indexOf(lastUci[2] ?? "a"),
              }
            : null
        }
        checkSquare={checkSq}
        onSquare={onSquare}
      />
      {playerRow(orientation)}

      <p role="status" className="glass-row mx-auto mt-2 w-fit min-w-44 px-5 py-1.5 text-center font-bold">
        {resultTitle()}
        {match.status === "finished" && match.endReason ? ` · ${match.endReason}` : ""}
        {status.kind === "playing" && status.check && match.status === "active" && !myTurn
          ? " · خصمك في كش"
          : ""}
        {match.status === "finished" &&
        match.kind === "matchmaking" &&
        myColor &&
        (myColor === "w" ? match.whiteRatingDelta : match.blackRatingDelta) !== null
          ? ` · Elo ${arSigned(
              (myColor === "w" ? match.whiteRatingDelta : match.blackRatingDelta) ?? 0,
            )}`
          : ""}
      </p>

      {match.drawOfferBy && match.drawOfferBy !== myColor && match.status === "active" && (
        <div className="glass-amber pop-in mb-3 flex items-center justify-between gap-3 p-4">
          <p className="font-bold">خصمك يعرض التعادل</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => draw.mutate("accept")} className="btn-green px-4 py-2">
              قبول
            </button>
            <button type="button" onClick={() => draw.mutate("decline")} className="btn-card px-4 py-2 font-bold">
              رفض
            </button>
          </div>
        </div>
      )}
      {match.status === "active" && match.guestJoined && !match.opponentOnline && match.moves.length >= 2 && (
        <div className="glass-row pop-in mb-3 flex items-center justify-between gap-3 px-4 py-3">
          <p className="font-semibold">خصمك غير متصل حالياً. إن غاب أكثر من دقيقتين تقدر تحسمها لصالحك.</p>
          <button
            type="button"
            onClick={() => claimAbsence.mutate()}
            disabled={claimAbsence.isPending}
            className="btn-card shrink-0 px-4 py-2 font-bold"
          >
            حسم لغياب الخصم
          </button>
        </div>
      )}
      {match.drawOfferBy === myColor && match.status === "active" && (
        <p className="mb-3 text-center text-sm text-[var(--dim)]">أرسلت عرض تعادل، بانتظار رد خصمك.</p>
      )}

      {match.status === "cancelled" ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" onClick={leaveSession} className="btn-green px-4 py-3 text-lg">
            مباراة جديدة
          </button>
          <button type="button" onClick={leaveSession} className="btn-card px-4 py-3 text-lg font-bold">
            مباراة أخرى
          </button>
        </div>
      ) : match.status === "finished" ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => rematch.mutate()}
            disabled={rematch.isPending}
            className="btn-green px-4 py-3 text-lg"
          >
            {match.kind === "matchmaking" ? "مباراة جديدة ضد نفس الخصم" : "مباراة جديدة بنفس الرمز"}
          </button>
          <button
            type="button"
            onClick={() => setShowAnalysis(true)}
            disabled={match.moves.length === 0}
            className="btn-card px-4 py-3 text-lg font-bold disabled:opacity-40"
          >
            تحليل المباراة
          </button>
          <button type="button" onClick={leaveSession} className="btn-card px-4 py-3 text-lg font-bold">
            مباراة أخرى
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setShowAnalysis(true)}
            disabled={match.moves.length === 0}
            className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap disabled:opacity-40"
          >
            تحليل
          </button>
          <button
            type="button"
            onClick={() => draw.mutate("offer")}
            disabled={match.status !== "active" || match.drawOfferBy === myColor}
            className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap disabled:opacity-40"
          >
            عرض تعادل
          </button>
          {match.moves.length === 0 && match.kind === "friend" ? (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap"
            >
              إلغاء المباراة
            </button>
          ) : (
            <button
              type="button"
              onClick={() => (getPrefs().confirmResign ? setConfirmResign(true) : resign.mutate())}
              className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap"
            >
              استسلام
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-[var(--danger)]/20 px-4 py-3 font-semibold text-red-200">
          {error}
        </p>
      )}

      <h3 className="mt-5 mb-2 font-bold">📜 النقلات</h3>
      <MoveList sans={match.sans} />

      {confirmResign && match.status === "active" && (
        <ConfirmDialog
          title="تستسلم؟"
          body="تنتهي المباراة فوراً بفوز خصمك وتُسجل في سجلك، وفي المباراة المصنفة ينقص تقييمك. ما تقدر تتراجع بعد التأكيد."
          confirmLabel="نعم، أستسلم"
          pending={resign.isPending}
          onCancel={() => setConfirmResign(false)}
          onConfirm={() => {
            setConfirmResign(false);
            resign.mutate();
          }}
        />
      )}
      {confirmCancel && match.moves.length === 0 && match.status !== "finished" && match.status !== "cancelled" && (
        <ConfirmDialog
          title="تلغي المباراة؟"
          body="لسا ما بدأت النقلات، فالإلغاء ما يسجل فوزاً ولا خسارة لأي أحد، والرمز يبطل."
          confirmLabel="نعم، ألغِها"
          pending={cancel.isPending}
          onCancel={() => setConfirmCancel(false)}
          onConfirm={() => {
            setConfirmCancel(false);
            cancel.mutate();
          }}
        />
      )}
      {promotionMoves && myColor && (
        <PromotionPicker
          color={myColor}
          onPick={(type: PieceType) => {
            const move = promotionMoves.find((m) => m.promotion === type);
            setPromotionMoves(null);
            setSelected(null);
            if (move) moveMutation.mutate(moveToUci(move));
          }}
          onCancel={() => setPromotionMoves(null)}
        />
      )}
    </div>
  );
}
