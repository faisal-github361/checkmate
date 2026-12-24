import { useEffect, useMemo, useRef, useState } from "react";
import {
  START_FEN,
  applyMove,
  findLegalMove,
  formatScore,
  inCheck,
  isMateScore,
  kingSquare,
  moveToSan,
  moveToUci,
  parseFen,
  searchBest,
  toFen,
  type ChessState,
  type Color,
} from "../../server/src/chess";
import { Board, MoveList } from "./Board";
import { arNum } from "./lib";
import { stockfishAvailable, stockfishFailureReason, stockfishSearch } from "./stockfish";

type Classification = "excellent" | "good" | "mistake" | "blunder";

const CLASS_LABEL: Record<Classification, string> = {
  excellent: "ممتازة",
  good: "جيدة",
  mistake: "خطأ",
  blunder: "خطأ فادح",
};

const CLASS_COLOR: Record<Classification, string> = {
  excellent: "#a8742f",
  good: "#8a6a45",
  mistake: "#c07a24",
  blunder: "#c0453e",
};

interface PlyAnalysis {
  ply: number;
  color: Color;
  san: string;
  classification: Classification;
  loss: number;
  bestSan: string;
  bestFrom: number;
  bestTo: number;
  /** التقييم بعد النقلة من منظور الأبيض بالسنتي بيدق */
  evalAfterWhite: number;
  stateAfter: ChessState;
  lastMove: { from: number; to: number };
}

function capScore(score: number): number {
  if (isMateScore(score)) {
    const plies = 100000 - Math.abs(score);
    return Math.sign(score) * Math.max(900, 1500 - plies * 25);
  }
  return Math.max(-1500, Math.min(1500, score));
}

function classify(loss: number, playedBest: boolean): Classification {
  if (playedBest || loss <= 20) return "excellent";
  if (loss <= 90) return "good";
  if (loss <= 250) return "mistake";
  return "blunder";
}

export function Analysis({
  movesUci,
  orientation,
  playerColor,
  onClose,
}: {
  movesUci: string[];
  orientation: Color;
  playerColor: Color;
  onClose: () => void;
}) {
  const [results, setResults] = useState<PlyAnalysis[] | null>(null);
  const [progress, setProgress] = useState(0);
  const [ply, setPly] = useState(-1);
  const [copiedPgn, setCopiedPgn] = useState(false);
  const [engineName, setEngineName] = useState<string>("جاري التحقق من المحرك…");
  const cancelled = useRef(false);

  useEffect(() => {
    cancelled.current = false;
    (async () => {
      // إعادة بناء الوضعيات
      const states: ChessState[] = [parseFen(START_FEN)];
      const played: { san: string; uci: string; from: number; to: number }[] = [];
      let state = states[0]!;
      for (const uci of movesUci) {
        const move = findLegalMove(state, uci);
        if (!move) break;
        played.push({ san: moveToSan(state, move), uci, from: move.from, to: move.to });
        state = applyMove(state, move);
        states.push(state);
      }
      // التحليل بمحرك Stockfish 11 الحقيقي (WASM) إن توفر، وإلا المحرك المدمج
      const useStockfish = await stockfishAvailable();
      if (cancelled.current) return;
      setEngineName(
        useStockfish
          ? "Stockfish 11"
          : `المحرك المدمج (تعذر تحميل Stockfish: ${stockfishFailureReason() || "غير معروف"})`,
      );
      const searches: { score: number; bestSan: string; bestUci: string; bestFrom: number; bestTo: number }[] = [];
      for (let i = 0; i < states.length; i++) {
        if (cancelled.current) return;
        const s = states[i]!;
        let score: number | null = null;
        let bestUci = "";
        if (useStockfish) {
          const engine = await stockfishSearch(toFen(s), {
            depth: 14,
            movetimeMs: 300,
            skill: 20,
          });
          if (cancelled.current) return;
          if (engine) {
            bestUci = engine.bestMove ?? "";
            score =
              engine.mate !== null
                ? Math.sign(engine.mate) * (100000 - Math.max(1, Math.abs(engine.mate) * 2 - 1))
                : engine.scoreCp;
          }
        }
        if (score === null) {
          const result = searchBest(s, 2);
          score = result.score;
          bestUci = result.move ? moveToUci(result.move) : "";
        }
        const bestMove = bestUci ? findLegalMove(s, bestUci) : null;
        searches.push({
          score,
          bestSan: bestMove ? moveToSan(s, bestMove) : "—",
          bestUci,
          bestFrom: bestMove?.from ?? -1,
          bestTo: bestMove?.to ?? -1,
        });
        setProgress(i + 1);
      }
      const analysis: PlyAnalysis[] = played.map((p, i) => {
        const before = searches[i]!;
        const after = searches[i + 1]!;
        const color: Color = i % 2 === 0 ? "w" : "b";
        const bestScore = capScore(before.score);
        const playedScore = -capScore(after.score);
        const loss = Math.max(0, Math.round(bestScore - playedScore));
        const evalAfterWhite = color === "w" ? -after.score : after.score;
        return {
          ply: i,
          color,
          san: p.san,
          classification: classify(loss, before.bestUci === p.uci),
          loss,
          bestSan: before.bestSan,
          bestFrom: before.bestFrom,
          bestTo: before.bestTo,
          evalAfterWhite,
          stateAfter: states[i + 1]!,
          lastMove: { from: p.from, to: p.to },
        };
      });
      if (!cancelled.current) {
        setResults(analysis);
        setPly(analysis.length - 1);
      }
    })();
    return () => {
      cancelled.current = true;
    };
  }, [movesUci]);

  const accuracy = useMemo(() => {
    if (!results) return null;
    const per = (color: Color) => {
      const list = results.filter((r) => r.color === color);
      if (list.length === 0) return null;
      const avg =
        list.reduce((sum, r) => sum + 100 * Math.exp(-r.loss / 250), 0) / list.length;
      return Math.round(avg);
    };
    return { w: per("w"), b: per("b") };
  }, [results]);

  const counts = useMemo(() => {
    if (!results) return null;
    const count = (color: Color, cls: Classification) =>
      results.filter((r) => r.color === color && r.classification === cls).length;
    return (color: Color) => ({
      excellent: count(color, "excellent"),
      good: count(color, "good"),
      mistake: count(color, "mistake"),
      blunder: count(color, "blunder"),
    });
  }, [results]);

  // تنقّل بلوحة المفاتيح: الأسهم وHome/End (الاتجاه يوافق أزرار السابق/التالي)
  useEffect(() => {
    if (!results || results.length === 0) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPly((p) => Math.min(results.length - 1, p + 1));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setPly((p) => Math.max(-1, p - 1));
      } else if (event.key === "Home") {
        event.preventDefault();
        setPly(-1);
      } else if (event.key === "End") {
        event.preventDefault();
        setPly(results.length - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [results]);

  const copyPgn = async () => {
    if (!results) return;
    const pgn = results
      .map((r, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${r.san}` : r.san))
      .join(" ");
    try {
      await navigator.clipboard.writeText(pgn);
      setCopiedPgn(true);
      setTimeout(() => setCopiedPgn(false), 2000);
    } catch {
      setCopiedPgn(false);
    }
  };

  const current = results && ply >= 0 ? results[ply] : undefined;
  const boardState = current ? current.stateAfter : parseFen(START_FEN);
  const checkSq = inCheck(boardState, boardState.turn) ? kingSquare(boardState, boardState.turn) : null;
  const evalWhite = current ? current.evalAfterWhite : 0;
  const whiteShare = 50 + 50 * Math.tanh(capScore(evalWhite) / 600);

  return (
    <div className="screen-enter mx-auto w-full max-w-2xl px-4 pb-32">
      <div className="flex items-center justify-between py-4">
        <div>
          <h2 className="text-2xl font-extrabold">تحليل المباراة 🔍</h2>
          <p className="text-sm font-semibold text-[var(--dim)]">
            المحرك: <span dir="ltr">{engineName}</span>
          </p>
        </div>
        <button type="button" onClick={onClose} className="btn-card px-4 py-2 font-semibold">
          رجوع
        </button>
      </div>

      {!results ? (
        <div className="glass-panel p-8 text-center">
          <p className="text-lg font-semibold">جاري تحليل النقلات…</p>
          <p className="mt-2 text-[var(--dim)]">
            {arNum(progress)} من {arNum(movesUci.length + 1)} وضعية
          </p>
          <div className="progress-track mx-auto mt-5 h-3 w-full max-w-xs">
            <div
              className="progress-fill"
              style={{ width: `${(progress / Math.max(1, movesUci.length + 1)) * 100}%` }}
            />
          </div>
        </div>
      ) : results.length === 0 ? (
        <p className="glass-panel p-8 text-center text-[var(--dim)]">
          ما فيه نقلات لتحليلها بعد.
        </p>
      ) : (
        <>
          {accuracy && counts && (
            <div className="mb-4 grid grid-cols-2 gap-3">
              {(["w", "b"] as Color[]).map((color) => {
                const c = counts(color);
                const acc = color === "w" ? accuracy.w : accuracy.b;
                const isPlayer = color === playerColor;
                return (
                  <div key={color} className="glass-panel p-4">
                    <p className="font-bold">
                      {color === "w" ? "الأبيض" : "الأسود"}
                      {isPlayer ? " (أنت)" : ""}
                    </p>
                    <p className="mt-1 text-3xl font-extrabold text-[var(--accent)]">
                      {acc === null ? "—" : `${arNum(acc)}٪`}
                      <span className="mr-2 text-sm font-semibold text-[var(--dim)]">دقة</span>
                    </p>
                    <ul className="mt-2 space-y-0.5 text-sm">
                      {(Object.keys(CLASS_LABEL) as Classification[]).map((cls) => (
                        <li key={cls} className="flex items-center gap-2">
                          <span
                            className="inline-block h-2.5 w-2.5 rounded-full"
                            style={{ background: CLASS_COLOR[cls] }}
                          />
                          {CLASS_LABEL[cls]}: {arNum(c[cls])}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex gap-3">
            <div className="min-w-0 flex-1">
              <Board
                state={boardState}
                orientation={orientation}
                lastMove={current?.lastMove ?? null}
                checkSquare={checkSq}
                bestMove={
                  current && (current.classification === "mistake" || current.classification === "blunder")
                    ? { from: current.bestFrom, to: current.bestTo }
                    : null
                }
              />
            </div>
            <div className="flex w-8 flex-col items-center gap-2" aria-label="شريط التقييم">
              <span className="text-xs font-bold" dir="ltr">
                {formatScore(evalWhite)}
              </span>
              <div className="relative w-4 flex-1 overflow-hidden rounded-full bg-[#171512] ring-1 ring-white/20">
                <div
                  className="absolute right-0 bottom-0 left-0 bg-[#f7efe4] transition-all duration-300"
                  style={{ height: `${orientation === "w" ? whiteShare : 100 - whiteShare}%` }}
                />
              </div>
              <span className="text-[10px] text-[var(--dim)]">التقييم</span>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2">
            <button
              type="button"
              className="btn-card px-4 py-2 font-semibold disabled:opacity-40"
              disabled={ply < 0}
              onClick={() => setPly((p) => Math.max(-1, p - 1))}
            >
              → السابق
            </button>
            <p className="text-center font-semibold">
              {current
                ? `النقلة ${arNum(current.ply + 1)} من ${arNum(results.length)}`
                : "وضعية البداية"}
            </p>
            <button
              type="button"
              className="btn-card px-4 py-2 font-semibold disabled:opacity-40"
              disabled={ply >= results.length - 1}
              onClick={() => setPly((p) => Math.min(results.length - 1, p + 1))}
            >
              التالي ←
            </button>
          </div>

          {current && (
            <div className="mt-3 glass-panel p-4">
              <p className="flex flex-wrap items-center gap-2 text-lg">
                <span dir="ltr" className="font-extrabold">
                  {current.san}
                </span>
                <span
                  className="rounded-full px-3 py-0.5 text-sm font-bold text-white"
                  style={{ background: CLASS_COLOR[current.classification] }}
                >
                  {CLASS_LABEL[current.classification]}
                </span>
                <span className="text-sm text-[var(--dim)]">
                  {current.color === "w" ? "نقلة الأبيض" : "نقلة الأسود"}
                </span>
              </p>
              {current.classification === "excellent" ? (
                <p className="mt-2 text-[var(--dim)]">هذه أفضل نقلة في الوضعية أو قريبة منها جداً.</p>
              ) : (
                <p className="mt-2 text-[var(--dim)]">
                  أفضل نقلة كانت{" "}
                  <span dir="ltr" className="font-bold text-[var(--text)]">
                    {current.bestSan}
                  </span>{" "}
                  (محددة بالذهبي على الرقعة). خسرت النقلة حوالي{" "}
                  {arNum(current.loss)} من مئة بيدق من التقييم.
                </p>
              )}
            </div>
          )}

          <div className="mt-5 mb-2 flex items-center justify-between gap-3">
            <h3 className="font-bold">📜 كل النقلات</h3>
            <button
              type="button"
              onClick={copyPgn}
              className="btn-card px-4 py-1.5 text-sm font-bold"
              aria-label="نسخ نقلات المباراة بصيغة PGN"
            >
              {copiedPgn ? "✓ اننسخت" : "نسخ PGN"}
            </button>
          </div>
          <div className="mb-3">
            <MoveList sans={results.map((r) => r.san)} activePly={ply} onPick={setPly} />
          </div>
          <ul className="space-y-1.5">
            {results.map((r) => (
              <li key={r.ply}>
                <button
                  type="button"
                  onClick={() => setPly(r.ply)}
                  aria-label={`تحليل النقلة ${r.ply + 1} ${r.san} ${CLASS_LABEL[r.classification]}`}
                  className={`move-row flex w-full items-center gap-3 px-3 py-2 text-right ${
                    ply === r.ply ? "move-row-active" : ""
                  }`}
                >
                  <span className="w-8 text-sm text-[var(--dim)]">{arNum(r.ply + 1)}</span>
                  <span dir="ltr" className="w-16 font-bold">
                    {r.san}
                  </span>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-xs font-bold text-white"
                    style={{ background: CLASS_COLOR[r.classification] }}
                  >
                    {CLASS_LABEL[r.classification]}
                  </span>
                  {r.classification !== "excellent" && (
                    <span className="mr-auto text-sm text-[var(--dim)]">
                      الأفضل: <span dir="ltr" className="font-semibold text-[var(--text)]">{r.bestSan}</span>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
