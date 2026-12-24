import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  applyMove,
  bestDefense,
  canForceMate,
  gameStatus,
  inCheck,
  kingSquare,
  legalMoves,
  moveToSan,
  moveToUci,
  parseFen,
  type ChessState,
  type Color,
  type Move,
  type PieceType,
} from "../../server/src/chess";
import { api } from "./api";
import { Board, PromotionPicker } from "./Board";
import { PUZZLES, PUZZLE_SET_SIZE, puzzleRotation, type Puzzle } from "./puzzleData";
import { arNum, buzz, formatCountdown, getPrefs, playTone } from "./lib";
import { useNow } from "./hooks";

function mateLabel(puzzle: Puzzle): string {
  return puzzle.mateIn === 1 ? "كش مات في نقلة واحدة" : "كش مات في نقلتين";
}

/** تصنيف اللغز الظاهر: عمق المات */
function classLabel(puzzle: Puzzle): string {
  return puzzle.mateIn === 1 ? "مات في ١" : "مات في ٢";
}

function timezoneLabel(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "توقيت جهازك";
  }
}

export function PuzzlesSection({
  solvedIds,
  puzzleRating,
  openPuzzleId,
  onConsumeOpen,
  sessionToken,
}: {
  solvedIds: string[];
  puzzleRating: number;
  openPuzzleId: string | null;
  onConsumeOpen: () => void;
  sessionToken: string | null;
}) {
  const [current, setCurrent] = useState<Puzzle | null>(null);
  const [showNewSet, setShowNewSet] = useState(false);
  const now = useNow();
  const rotation = puzzleRotation(now);
  const slotRef = useRef(rotation.slot);

  useEffect(() => {
    if (openPuzzleId) {
      const puzzle = PUZZLES.find((p) => p.id === openPuzzleId);
      if (puzzle) setCurrent(puzzle);
      onConsumeOpen();
    }
  }, [openPuzzleId, onConsumeOpen]);

  // وصلت مجموعة جديدة أثناء فتح الصفحة
  useEffect(() => {
    if (slotRef.current !== rotation.slot) {
      slotRef.current = rotation.slot;
      setShowNewSet(true);
      buzz([20, 60, 20]);
    }
  }, [rotation.slot]);

  const setSolvedCount = rotation.puzzles.filter((p) => solvedIds.includes(p.id)).length;
  const nextUnsolved = (from: Puzzle): Puzzle | undefined => {
    const list = rotation.puzzles;
    const idx = list.findIndex((p) => p.id === from.id);
    for (let step = 1; step <= list.length; step++) {
      const candidate = list[(idx + step) % list.length];
      if (candidate && candidate.id !== from.id && !solvedIds.includes(candidate.id)) {
        return candidate;
      }
    }
    return undefined;
  };

  if (current) {
    const upcoming = nextUnsolved(current);
    return (
      <PuzzlePlayer
        key={current.id}
        puzzle={current}
        sessionToken={sessionToken}
        alreadySolved={solvedIds.includes(current.id)}
        onBack={() => setCurrent(null)}
        nextLabel={upcoming ? "اللغز التالي ←" : "🎉 خلصت مجموعة الفترة"}
        onNext={() => {
          if (upcoming) setCurrent(upcoming);
          else setCurrent(null);
        }}
      />
    );
  }

  const featured = rotation.featured;
  const countdown = formatCountdown(rotation.nextChangeAt.getTime() - now.getTime());

  return (
    <div className="screen-enter mx-auto w-full max-w-3xl px-4 pb-32">
      <div className="py-4">
        <h2 className="text-2xl font-extrabold">الألغاز 🧩</h2>
        <p className="mt-1 text-[var(--dim)]">
          تتجدد كل ١٢ ساعة (منتصف الليل والظهر بتوقيت {timezoneLabel()}) · مجموعة جديدة بعد{" "}
          {countdown}، الساعة{" "}
          {rotation.nextChangeAt.toLocaleTimeString("ar-SA", { hour: "numeric", minute: "2-digit" })}
        </p>
        <p className="mt-0.5 text-[var(--dim)]">
          حللت {arNum(setSolvedCount)} من {arNum(PUZZLE_SET_SIZE)} ألغاز هذه الفترة · تقييم
          الألغاز {arNum(puzzleRating)}
        </p>
        <div className="progress-track mt-3 h-3">
          <div
            className="progress-fill"
            style={{ width: `${(setSolvedCount / PUZZLE_SET_SIZE) * 100}%` }}
          />
        </div>
      </div>

      {showNewSet && (
        <div className="glass-row pop-in mb-4 flex items-center justify-between gap-3 px-4 py-3">
          <p className="font-bold">✨ وصلت ألغاز جديدة لهذه الفترة</p>
          <button
            type="button"
            onClick={() => setShowNewSet(false)}
            className="btn-card shrink-0 px-4 py-1.5 font-bold"
          >
            تمام
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => setCurrent(featured)}
        className="glass-amber mb-4 flex w-full items-center justify-between gap-4 p-5 text-right"
      >
        <span>
          <span className="block text-2xl font-extrabold text-white">⭐ لغز الفترة</span>
          <span className="mt-1 block font-semibold text-white/85">
            {featured.title} · {mateLabel(featured)}
            {solvedIds.includes(featured.id) ? " · حليته ✓" : ""}
          </span>
          <span className="mt-0.5 block text-sm font-semibold text-white/75">
            يتغير بعد {countdown} مع بقية المجموعة
          </span>
        </span>
        <span className="glass-chip px-5 py-2.5 text-lg font-extrabold">
          حل!
        </span>
      </button>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {rotation.puzzles.map((puzzle) => {
          const solved = solvedIds.includes(puzzle.id);
          const isFeatured = puzzle.id === featured.id;
          const state = parseFen(puzzle.fen);
          return (
            <button
              key={puzzle.id}
              type="button"
              onClick={() => setCurrent(puzzle)}
              aria-label={`لغز ${puzzle.title}، ${mateLabel(puzzle)}${solved ? "، محلول" : ""}`}
              className="glass-tile p-3 text-right"
            >
              <span className="pointer-events-none block">
                <Board state={state} orientation={state.turn} coordinates={false} decorative />
              </span>
              <span className="mt-2 flex items-center justify-between gap-2">
                <span className="font-bold">
                  {isFeatured ? "⭐ " : ""}
                  {puzzle.title}
                </span>
                {solved && <span className="glass-chip px-2 py-0.5 text-xs font-extrabold">✓ محلول</span>}
              </span>
              <span className="mt-1 flex items-center gap-1.5 text-sm text-[var(--dim)]">
                <span className="glass-chip px-2 py-0.5 text-xs font-extrabold">{classLabel(puzzle)}</span>
                {state.turn === "w" ? "الأبيض يلعب" : "الأسود يلعب"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function PuzzlePlayer({
  puzzle,
  sessionToken,
  alreadySolved,
  onBack,
  onNext,
  nextLabel,
}: {
  puzzle: Puzzle;
  sessionToken: string | null;
  alreadySolved: boolean;
  onBack: () => void;
  onNext: () => void;
  nextLabel: string;
}) {
  const attacker: Color = useMemo(() => parseFen(puzzle.fen).turn, [puzzle]);
  const [state, setState] = useState<ChessState>(() => parseFen(puzzle.fen));
  const [movesLeft, setMovesLeft] = useState<number>(puzzle.mateIn);
  const [selected, setSelected] = useState<number | null>(null);
  const [promotionMoves, setPromotionMoves] = useState<Move[] | null>(null);
  const [feedback, setFeedback] = useState<"" | "wrong" | "good" | "solved">("");
  const [lastMove, setLastMove] = useState<{ from: number; to: number } | null>(null);
  const [hintSquare, setHintSquare] = useState<number | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [solutionMoves, setSolutionMoves] = useState<string[]>([]);
  const [snapshots, setSnapshots] = useState<
    { state: ChessState; movesLeft: number; solutionMoves: string[] }[]
  >([]);
  const busyRef = useRef(false);
  const queryClient = useQueryClient();

  const record = useMutation({
    mutationFn: (moves: string[]) =>
      api.recordPuzzleSolved({
        puzzleId: puzzle.id,
        solutionMoves: moves,
        sessionToken: sessionToken ?? undefined,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
    onError: () => {},
  });

  const reset = () => {
    setState(parseFen(puzzle.fen));
    setMovesLeft(puzzle.mateIn);
    setSelected(null);
    setFeedback("");
    setLastMove(null);
    setHintSquare(null);
    setSolutionMoves([]);
    setSnapshots([]);
    busyRef.current = false;
  };

  const undoRound = () => {
    const prev = snapshots[snapshots.length - 1];
    if (!prev || busyRef.current || feedback === "solved") return;
    setSnapshots(snapshots.slice(0, -1));
    setState(prev.state);
    setMovesLeft(prev.movesLeft);
    setSolutionMoves(prev.solutionMoves);
    setSelected(null);
    setLastMove(null);
    setHintSquare(null);
    setFeedback("");
  };

  const legal = state.turn === attacker && feedback !== "solved" ? legalMoves(state) : [];
  const targets = selected === null ? [] : legal.filter((m) => m.from === selected);
  const checkSq = inCheck(state, state.turn) ? kingSquare(state, state.turn) : null;

  const tryMove = (move: Move) => {
    if (busyRef.current) return;
    const next = applyMove(state, move);
    const status = gameStatus(next);
    const isMate = status.kind === "checkmate";
    const keepsMate =
      isMate ||
      (movesLeft > 1 && status.kind === "playing" && canForceMate(next, attacker, movesLeft - 1));
    setSelected(null);
    setHintSquare(null);
    if (!keepsMate) {
      buzz([35, 50, 35]);
      playTone("wrong");
      setAttempts((a) => a + 1);
      setFeedback("wrong");
      busyRef.current = true;
      const before = state;
      setState(next);
      setLastMove({ from: move.from, to: move.to });
      setTimeout(() => {
        setState(before);
        setLastMove(null);
        setFeedback("");
        busyRef.current = false;
      }, 900);
      return;
    }
    setSnapshots((s) => [...s, { state, movesLeft, solutionMoves }]);
    const afterAttacker = [...solutionMoves, moveToUci(move)];
    setSolutionMoves(afterAttacker);
    setState(next);
    setLastMove({ from: move.from, to: move.to });
    if (isMate) {
      buzz([20, 60, 20, 60, 80]);
      playTone("solved");
      setFeedback("solved");
      if (!alreadySolved) record.mutate(afterAttacker);
      return;
    }
    buzz(12);
    playTone("move");
    setFeedback("good");
    busyRef.current = true;
    const remaining = movesLeft - 1;
    setTimeout(() => {
      const defense = bestDefense(next, attacker, remaining);
      if (defense) {
        setState(applyMove(next, defense));
        setLastMove({ from: defense.from, to: defense.to });
        setSolutionMoves([...afterAttacker, moveToUci(defense)]);
      }
      setMovesLeft(remaining);
      setFeedback("");
      busyRef.current = false;
    }, 650);
  };

  const onSquare = (square: number) => {
    if (busyRef.current || feedback === "solved" || state.turn !== attacker) return;
    if (selected !== null) {
      const options = targets.filter((m) => m.to === square);
      if (options.length > 1) {
        setPromotionMoves(options);
        return;
      }
      if (options.length === 1) {
        tryMove(options[0]!);
        return;
      }
    }
    const piece = state.board[square];
    if (piece && piece.color === attacker) setSelected(square === selected ? null : square);
    else setSelected(null);
  };

  const showHint = () => {
    const solution = legalMoves(state).find((m) => {
      const next = applyMove(state, m);
      const status = gameStatus(next);
      return (
        status.kind === "checkmate" ||
        (movesLeft > 1 && status.kind === "playing" && canForceMate(next, attacker, movesLeft - 1))
      );
    });
    if (solution) {
      setHintSquare(solution.from);
      setSelected(solution.from);
    }
  };

  const statusText =
    feedback === "solved"
      ? alreadySolved
        ? "أحسنت! حليته مرة ثانية ✓"
        : "أحسنت! حللت اللغز ✓ +٨ تقييم"
      : feedback === "wrong"
        ? "مو هذه النقلة، المات يضيع. حاول مرة ثانية"
        : feedback === "good"
          ? "نقلة صحيحة! أكمل المات"
          : `${attacker === "w" ? "الأبيض" : "الأسود"} يلعب: ${mateLabel(puzzle)}`;

  return (
    <div className="screen-enter mx-auto w-full max-w-2xl px-4 pb-32">
      <div className="flex items-center justify-between py-4">
        <div>
          <h2 className="text-2xl font-extrabold">{puzzle.title}</h2>
          <p className="text-sm text-[var(--dim)]">
            <span className="glass-chip mr-1 px-2 py-0.5 text-xs font-extrabold">{classLabel(puzzle)}</span>{" "}
            {mateLabel(puzzle)}
            {attempts > 0 && ` · محاولات خاطئة: ${arNum(attempts)}`}
            {alreadySolved && " · محلول من قبل ✓"}
          </p>
        </div>
        <button type="button" onClick={onBack} className="btn-card px-4 py-2 font-semibold">
          كل الألغاز
        </button>
      </div>

      <div className={feedback === "wrong" ? "shake" : undefined}>
        <Board
          state={state}
          orientation={attacker}
          selected={selected}
          legalTargets={getPrefs().showLegalMoves ? targets : []}
          lastMove={lastMove}
          checkSquare={checkSq}
          hintSquare={hintSquare}
          onSquare={onSquare}
        />
      </div>

      <p
        role="status"
        className="glass-row mx-auto mt-3 w-fit min-w-56 px-5 py-2 text-center text-lg font-bold"
        style={{
          color:
            feedback === "solved" || feedback === "good"
              ? "var(--accent)"
              : feedback === "wrong"
                ? "var(--danger)"
                : undefined,
        }}
      >
        {statusText}
      </p>

      {feedback === "solved" ? (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onNext} className="btn-green px-4 py-3 text-lg">
            {nextLabel}
          </button>
          <button type="button" onClick={onBack} className="btn-card px-4 py-3 text-lg font-bold">
            كل الألغاز
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <button type="button" onClick={showHint} className="btn-card px-2 py-3 font-bold">
            💡 تلميح
          </button>
          <button
            type="button"
            onClick={undoRound}
            disabled={snapshots.length === 0}
            className="btn-card px-2 py-3 font-bold disabled:opacity-40"
          >
            ↩️ تراجع
          </button>
          <button type="button" onClick={reset} className="btn-card px-2 py-3 font-bold">
            من جديد
          </button>
        </div>
      )}
      {hintSquare !== null && feedback !== "solved" && (
        <p className="mt-2 text-center text-sm text-[var(--dim)]">
          القطعة المحددة بالأصفر هي بداية الحل:{" "}
          <span dir="ltr" className="font-bold text-[var(--text)]">
            {(() => {
              const m = legalMoves(state).find((x) => x.from === hintSquare);
              return m ? moveToSan(state, m).replace(/[+#x=].*$/, "") : "";
            })()}
          </span>
        </p>
      )}

      {promotionMoves && (
        <PromotionPicker
          color={attacker}
          onPick={(type: PieceType) => {
            const move = promotionMoves.find((m) => m.promotion === type);
            setPromotionMoves(null);
            if (move) tryMove(move);
          }}
          onCancel={() => setPromotionMoves(null)}
        />
      )}
    </div>
  );
}
