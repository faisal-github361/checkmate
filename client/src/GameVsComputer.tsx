import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  START_FEN,
  applyMove,
  evaluateForTurn,
  gameStatus,
  inCheck,
  kingSquare,
  legalMoves,
  moveToSan,
  moveToUci,
  opposite,
  parseFen,
  positionKey,
  searchBest,
  toFen,
  findLegalMove,
  type ChessState,
  type Color,
  type Move,
  type PieceType,
} from "../../server/src/chess";
import { api } from "./api";
import { stockfishNewGame, stockfishSearch } from "./stockfish";
import { Board, CapturedRow, ConfirmDialog, MoveList, PromotionPicker } from "./Board";
import { Analysis } from "./Analysis";
import {
  DIFFICULTY_LABEL,
  DIFFICULTY_RATING,
  arNum,
  arSigned,
  buzz,
  categoryLabel,
  formatClock,
  getPrefs,
  playTone,
  timeLabel,
  type Difficulty,
} from "./lib";

export interface ComputerGameConfig {
  timeMinutes: number;
  difficulty: Difficulty;
  playerColor: Color;
}

type Finish =
  | { result: "win" | "loss" | "draw"; title: string; reason: string }
  | null;

function pickComputerMove(state: ChessState, difficulty: Difficulty): Move | null {
  if (difficulty === "easy") {
    const { scored } = searchBest(state, 1);
    if (scored.length === 0) return null;
    // السهل يغلط أحياناً: يختار من نقلات قريبة من الأفضل أو نقلة عشوائية
    if (Math.random() < 0.3) {
      const pool = scored.slice(0, Math.min(scored.length, 8));
      return pool[Math.floor(Math.random() * pool.length)]?.move ?? null;
    }
    const best = scored[0]!.score;
    const pool = scored.filter((s) => s.score >= best - 120);
    return pool[Math.floor(Math.random() * pool.length)]?.move ?? null;
  }
  const depth = difficulty === "medium" ? 2 : 3;
  const { scored } = searchBest(state, depth);
  if (scored.length === 0) return null;
  if (difficulty === "medium" && scored.length > 1 && Math.random() < 0.25) {
    const best = scored[0]!.score;
    const pool = scored.filter((s) => s.score >= best - 60);
    return pool[Math.floor(Math.random() * pool.length)]?.move ?? null;
  }
  return scored[0]?.move ?? null;
}

/** مستويات Stockfish: Skill Level ووقت التفكير لكل صعوبة */
const STOCKFISH_LEVEL: Record<Difficulty, { skill: number; movetimeMs: number; depth: number }> = {
  easy: { skill: 2, movetimeMs: 200, depth: 8 },
  medium: { skill: 8, movetimeMs: 400, depth: 12 },
  hard: { skill: 20, movetimeMs: 900, depth: 16 },
};

export function GameVsComputer({
  config,
  onExit,
  onNewGame,
  sessionToken,
}: {
  config: ComputerGameConfig;
  onExit: () => void;
  onNewGame: () => void;
  sessionToken: string | null;
}) {
  const { playerColor, difficulty, timeMinutes } = config;
  const computerColor = opposite(playerColor);
  const [state, setState] = useState<ChessState>(() => parseFen(START_FEN));
  const [history, setHistory] = useState<{ uci: string; san: string; from: number; to: number }[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [promotionMoves, setPromotionMoves] = useState<Move[] | null>(null);
  const [clocks, setClocks] = useState({ w: timeMinutes * 60000, b: timeMinutes * 60000 });
  const [finish, setFinish] = useState<Finish>(null);
  const [message, setMessage] = useState("");
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const recordedRef = useRef(false);
  const queryClient = useQueryClient();
  useEffect(() => {
    stockfishNewGame();
  }, []);

  const record = useMutation({
    mutationFn: (args: {
      result: "win" | "loss" | "draw";
      moves: string[];
      detail: string;
    }) =>
      api.recordComputerGame({
        result: args.result,
        difficulty,
        timeMinutes: timeMinutes as 1 | 3 | 5 | 10 | 30,
        moves: args.moves,
        playerColor,
        detail: args.detail,
        sessionToken: sessionToken ?? undefined,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
    onError: () => {},
  });

  const recordMutate = record.mutate;
  const endGame = useCallback(
    (result: "win" | "loss" | "draw", title: string, reason: string, moves: string[]) => {
      setFinish({ result, title, reason });
      setSelected(null);
      if (!recordedRef.current && moves.length > 0) {
        recordedRef.current = true;
        recordMutate({
          result,
          moves,
          detail: `ضد الكمبيوتر (${DIFFICULTY_LABEL[difficulty]}) · ${timeLabel(timeMinutes)} · ${reason}`,
        });
      }
    },
    [difficulty, timeMinutes, recordMutate],
  );

  const applyAndCheck = useCallback(
    (move: Move, current: ChessState, hist: typeof history) => {
      const san = moveToSan(current, move);
      const next = applyMove(current, move);
      const nextHist = [...hist, { uci: moveToUci(move), san, from: move.from, to: move.to }];
      setState(next);
      setHistory(nextHist);
      setSelected(null);
      if (move.captured) { buzz(18); playTone("capture"); } else playTone("move");
      const status = gameStatus(next);
      if (status.kind === "checkmate") { buzz([25, 60, 25, 60, 90]); playTone("solved"); }
      else if (status.kind === "playing" && inCheck(next, next.turn)) { buzz([15, 45, 15]); playTone("check"); }
      if (status.kind === "checkmate") {
        const playerWon = status.winner === playerColor;
        endGame(
          playerWon ? "win" : "loss",
          playerWon ? "فزت! كش مات" : "خسرت، كش مات",
          "كش مات",
          nextHist.map((h) => h.uci),
        );
      } else if (status.kind === "stalemate") {
        endGame("draw", "تعادل", "جمود، لا نقلات قانونية", nextHist.map((h) => h.uci));
      } else if (status.kind === "draw") {
        endGame(
          "draw",
          "تعادل",
          status.reason === "material" ? "قطع غير كافية للمات" : "خمسون نقلة بدون أخذ أو بيدق",
          nextHist.map((h) => h.uci),
        );
      } else {
        // تكرار الوضعية ثلاث مرات
        let replay = parseFen(START_FEN);
        const counts = new Map<string, number>();
        counts.set(positionKey(replay), 1);
        for (const h of nextHist) {
          const m = legalMoves(replay).find((x) => moveToUci(x) === h.uci);
          if (!m) break;
          replay = applyMove(replay, m);
          const key = positionKey(replay);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        if ((counts.get(positionKey(next)) ?? 0) >= 3) {
          endGame("draw", "تعادل", "تكرار الوضعية ثلاث مرات", nextHist.map((h) => h.uci));
        }
      }
      return next;
    },
    [endGame, playerColor],
  );

  // ساعة المباراة
  useEffect(() => {
    if (finish || showAnalysis) return;
    const timer = setInterval(() => {
      setClocks((prev) => {
        const next = { ...prev, [state.turn]: Math.max(0, prev[state.turn] - 100) };
        return next;
      });
    }, 100);
    return () => clearInterval(timer);
  }, [finish, showAnalysis, state.turn]);

  useEffect(() => {
    if (finish) return;
    if (clocks.w <= 0 || clocks.b <= 0) {
      const flagged: Color = clocks.w <= 0 ? "w" : "b";
      const playerWon = flagged === computerColor;
      endGame(
        playerWon ? "win" : "loss",
        playerWon ? "فزت! انتهى وقت الكمبيوتر" : "خسرت، انتهى وقتك",
        "انتهى الوقت",
        history.map((h) => h.uci),
      );
    }
  }, [clocks, finish, computerColor, endGame, history]);

  // نقلة الكمبيوتر: Stockfish 11 بمستوى قوة حسب الصعوبة، والمحرك المدمج بديلاً
  const thinkingRef = useRef(0);
  useEffect(() => {
    if (finish || showAnalysis || state.turn !== computerColor) return;
    const ticket = ++thinkingRef.current;
    const timer = setTimeout(async () => {
      const level = STOCKFISH_LEVEL[difficulty];
      const engine = await stockfishSearch(toFen(state), {
        skill: level.skill,
        movetimeMs: level.movetimeMs,
        depth: level.depth,
      }).catch(() => null);
      if (thinkingRef.current !== ticket) return;
      const move =
        (engine?.bestMove ? findLegalMove(state, engine.bestMove) : null) ??
        pickComputerMove(state, difficulty);
      if (move) applyAndCheck(move, state, history);
    }, 350);
    return () => {
      clearTimeout(timer);
      thinkingRef.current++;
    };
  }, [state, finish, showAnalysis, computerColor, difficulty, history, applyAndCheck]);

  const legal = useMemo(
    () => (state.turn === playerColor && !finish ? legalMoves(state) : []),
    [state, playerColor, finish],
  );
  const targets = selected === null ? [] : legal.filter((m) => m.from === selected);
  const lastMove = history[history.length - 1] ?? null;
  const checkSq = inCheck(state, state.turn) ? kingSquare(state, state.turn) : null;

  const onSquare = (square: number) => {
    if (finish || state.turn !== playerColor) return;
    if (selected !== null) {
      const options = targets.filter((m) => m.to === square);
      if (options.length > 1) {
        if (getPrefs().autoQueen) {
          const queen = options.find((m) => m.promotion === "q") ?? options[0]!;
          setSelected(null);
          applyAndCheck(queen, state, history);
          setMessage("");
          return;
        }
        setPromotionMoves(options);
        return;
      }
      if (options.length === 1) {
        applyAndCheck(options[0]!, state, history);
        setMessage("");
        return;
      }
    }
    const piece = state.board[square];
    if (piece && piece.color === playerColor) {
      setSelected(square === selected ? null : square);
    } else {
      setSelected(null);
    }
  };

  const onPromotion = (type: PieceType) => {
    const move = promotionMoves?.find((m) => m.promotion === type);
    setPromotionMoves(null);
    if (move) applyAndCheck(move, state, history);
  };

  const undo = () => {
    if (history.length === 0 || state.turn !== playerColor) return;
    const removeCount = history.length >= 2 ? 2 : 1;
    const nextHist = history.slice(0, history.length - removeCount);
    let replay = parseFen(START_FEN);
    for (const h of nextHist) {
      const m = legalMoves(replay).find((x) => moveToUci(x) === h.uci);
      if (!m) break;
      replay = applyMove(replay, m);
    }
    setHistory(nextHist);
    setState(replay);
    setSelected(null);
    setMessage("رجعنا نقلة. دورك الآن.");
  };

  const offerDraw = () => {
    if (finish) return;
    const evalForComputer = evaluateForTurn(
      state.turn === computerColor ? state : { ...state, turn: computerColor },
      2,
    );
    if (evalForComputer < 60) {
      endGame("draw", "تعادل", "قبل الكمبيوتر عرض التعادل", history.map((h) => h.uci));
    } else {
      setMessage("الكمبيوتر رفض التعادل، شايف نفسه متفوق.");
    }
  };

  if (showAnalysis) {
    return (
      <Analysis
        movesUci={history.map((h) => h.uci)}
        orientation={playerColor}
        playerColor={playerColor}
        onClose={() => setShowAnalysis(false)}
      />
    );
  }

  const playerRow = (color: Color) => {
    const isPlayer = color === playerColor;
    const active = state.turn === color && !finish;
    return (
      <div
        className={`player-row flex items-center justify-between gap-3 px-3 py-2 ${
          active ? "player-row-active" : ""
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="avatar-disc" aria-hidden="true">
            {isPlayer ? "♟" : "🤖"}
          </span>
          <div className="min-w-0">
            <p className="truncate font-bold">
              {isPlayer ? "أنت" : `الكمبيوتر (${DIFFICULTY_LABEL[difficulty]})`}
              <span className="mr-2 text-sm font-semibold text-[var(--dim)]">
                {isPlayer
                  ? color === "w"
                    ? "الأبيض"
                    : "الأسود"
                  : `تقييمه ${arNum(DIFFICULTY_RATING[difficulty])}`}
              </span>
              {active && <span className="mr-1.5 text-sm font-bold text-[var(--accent)]" aria-label="يلعب الآن">●</span>}
            </p>
            <CapturedRow state={state} byColor={color} />
          </div>
        </div>
        <div
          dir="ltr"
          className={`clock shrink-0 px-3.5 py-1.5 font-mono text-[22px] font-bold tabular-nums ${
            active ? "clock-active" : ""
          } ${clocks[color] < 20000 && !finish ? "clock-low" : ""}`}
          aria-label={`وقت ${isPlayer ? "ك" : "الكمبيوتر"} المتبقي ${formatClock(clocks[color])}`}
        >
          {formatClock(clocks[color])}
        </div>
      </div>
    );
  };

  return (
    <div className="screen-enter mx-auto w-full max-w-2xl px-4 pb-32">
      <div className="flex items-center justify-between py-3">
        <p className="font-semibold text-[var(--dim)]">
          {categoryLabel(timeMinutes)} · {timeLabel(timeMinutes)} · ضد الكمبيوتر ({DIFFICULTY_LABEL[difficulty]})
        </p>
        <button type="button" onClick={onExit} className="btn-card px-4 py-2 font-semibold">
          خروج
        </button>
      </div>

      {playerRow(computerColor)}
      <Board
        state={state}
        orientation={playerColor}
        selected={selected}
        legalTargets={getPrefs().showLegalMoves ? targets : []}
        lastMove={lastMove}
        checkSquare={checkSq}
        onSquare={onSquare}
      />
      {playerRow(playerColor)}

      <p role="status" className="glass-row mx-auto mt-2 w-fit min-w-44 px-5 py-1.5 text-center font-bold">
        {finish
          ? finish.title
          : message ||
            (state.turn === playerColor
              ? inCheck(state, playerColor)
                ? "كش! دورك، احمِ ملكك"
                : "دورك"
              : "الكمبيوتر يفكر…")}
      </p>

      {finish ? (
        <div className="glass-panel pop-in mt-3 p-5 text-center">
          <p className="text-5xl" aria-hidden="true">
            {finish.result === "win" ? "🏆" : finish.result === "draw" ? "🤝" : "♟"}
          </p>
          <p className="mt-2 text-[26px] font-extrabold">{finish.title}</p>
          <p className="mt-1 text-[var(--dim)]">{finish.reason}</p>
          {record.isSuccess && record.data.recorded && (
            <p className="mt-2 font-bold text-[var(--accent)]">
              تقييم {categoryLabel(timeMinutes)}: {arSigned(record.data.ratingDelta)} ←{" "}
              {arNum(
                timeMinutes <= 1
                  ? record.data.profile.bullet
                  : timeMinutes <= 5
                    ? record.data.profile.blitz
                    : record.data.profile.rapid,
              )}
            </p>
          )}
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button type="button" onClick={onNewGame} className="btn-green px-4 py-3 text-lg">
              مباراة جديدة
            </button>
            <button
              type="button"
              onClick={() => setShowAnalysis(true)}
              className="btn-card px-4 py-3 text-lg font-bold"
              disabled={history.length === 0}
            >
              تحليل المباراة
            </button>
            <button type="button" onClick={onExit} className="btn-card px-4 py-3 text-lg font-bold">
              الرئيسية
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => setShowAnalysis(true)}
            className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap disabled:opacity-40"
            disabled={history.length === 0}
          >
            🔍 تحليل
          </button>
          <button
            type="button"
            onClick={undo}
            className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap disabled:opacity-40"
            disabled={history.length === 0 || state.turn !== playerColor}
          >
            ↩️ تراجع
          </button>
          <button type="button" onClick={offerDraw} className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap">
            🤝 تعادل
          </button>
          <button
            type="button"
            onClick={() =>
              getPrefs().confirmResign
                ? setConfirmResign(true)
                : endGame("loss", "استسلمت", "استسلام", history.map((h) => h.uci))
            }
            className="btn-card flex items-center justify-center gap-1 px-1 py-3 text-[15px] leading-none font-bold whitespace-nowrap"
          >
            🏳️ استسلام
          </button>
        </div>
      )}

      <h3 className="mt-5 mb-2 font-bold">📜 النقلات</h3>
      <MoveList sans={history.map((h) => h.san)} />

      {confirmResign && !finish && (
        <ConfirmDialog
          title="تستسلم؟"
          body="تنتهي المباراة فوراً بخسارتك ويُسجل الاستسلام في سجلك وتقييمك. ما تقدر تتراجع بعد التأكيد."
          confirmLabel="نعم، أستسلم"
          onCancel={() => setConfirmResign(false)}
          onConfirm={() => {
            setConfirmResign(false);
            endGame("loss", "استسلمت", "استسلام", history.map((h) => h.uci));
          }}
        />
      )}
      {promotionMoves && (
        <PromotionPicker
          color={playerColor}
          onPick={onPromotion}
          onCancel={() => setPromotionMoves(null)}
        />
      )}
    </div>
  );
}
