// اختبارات آلية للمحرك وكتالوج الألغاز: bun test
// (الاستسلام/التعادل/انتهاء الوقت/الإعادة إجراءات خادم تُختبر يدوياً عبر الواجهة والأكشنز)
import { describe, expect, test } from "bun:test";
import {
  START_FEN,
  applyMove,
  canForceMate,
  findLegalMove,
  gameStatus,
  inCheck,
  moveToSan,
  parseFen,
  parseSquare,
  toFen,
  type ChessState,
} from "../server/src/chess";
import { PUZZLES } from "../server/src/puzzleCatalog";

function play(fen: string, ...ucis: string[]): ChessState {
  let state = parseFen(fen);
  for (const uci of ucis) {
    const move = findLegalMove(state, uci);
    if (!move) throw new Error(`نقلة غير قانونية في الاختبار: ${uci}`);
    state = applyMove(state, move);
  }
  return state;
}

describe("قواعد الشطرنج", () => {
  test("التبييت القصير ينقل الملك والقلعة وSAN صحيح", () => {
    const fen = "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1";
    const state = parseFen(fen);
    const move = findLegalMove(state, "e1g1");
    expect(move).not.toBeNull();
    expect(moveToSan(state, move!)).toBe("O-O");
    const next = applyMove(state, move!);
    expect(next.board[parseSquare("g1")]?.type).toBe("k");
    expect(next.board[parseSquare("f1")]?.type).toBe("r");
  });

  test("الأسر بالتجاوز يزيل البيدق المأسور", () => {
    const next = play("8/8/8/3Pp3/8/8/8/4K2k w - e6 0 1", "d5e6");
    expect(next.board[parseSquare("e6")]?.type).toBe("p");
    expect(next.board[parseSquare("e5")]).toBeNull();
  });

  test("الترقية لملكة مع كش مات", () => {
    const fen = "7k/5P2/6K1/8/8/8/8/8 w - - 0 1";
    const state = parseFen(fen);
    const move = findLegalMove(state, "f7f8q");
    expect(move).not.toBeNull();
    expect(moveToSan(state, move!)).toBe("f8=Q#");
    expect(gameStatus(applyMove(state, move!))).toEqual({ kind: "checkmate", winner: "w" });
  });

  test("كش ثم كش مات (مات الأحمق)", () => {
    const checked = play(START_FEN, "f2f3", "e7e5", "g2g4");
    expect(inCheck(checked, "w")).toBe(false);
    const mated = play(START_FEN, "f2f3", "e7e5", "g2g4", "d8h4");
    expect(gameStatus(mated)).toEqual({ kind: "checkmate", winner: "b" });
  });

  test("الجمود تعادل لا مات", () => {
    const state = parseFen("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(gameStatus(state)).toEqual({ kind: "stalemate" });
  });

  test("قطع غير كافية تعادل", () => {
    const state = parseFen("8/8/4k3/8/8/3NK3/8/8 w - - 0 1");
    expect(gameStatus(state)).toEqual({ kind: "draw", reason: "material" });
  });

  test("النقلة غير القانونية مرفوضة", () => {
    const state = parseFen(START_FEN);
    expect(findLegalMove(state, "e2e5")).toBeNull();
    expect(findLegalMove(state, "e7e5")).toBeNull(); // مو دور الأسود
  });

  test("FEN يروح ويرجع كما هو", () => {
    expect(toFen(parseFen(START_FEN))).toBe(START_FEN);
  });
});

describe("كتالوج الألغاز", () => {
  test("معرفات ثابتة وفريدة ومواضع قانونية", () => {
    const ids = new Set(PUZZLES.map((p) => p.id));
    expect(ids.size).toBe(PUZZLES.length);
    for (const puzzle of PUZZLES) {
      const state = parseFen(puzzle.fen);
      expect(gameStatus(state).kind).toBe("playing");
    }
  });

  test("كل لغز مات قسري في عدده المعلن لا أقل", () => {
    for (const puzzle of PUZZLES) {
      const state = parseFen(puzzle.fen);
      expect(canForceMate(state, state.turn, puzzle.mateIn)).toBe(true);
      if (puzzle.mateIn > 1) {
        expect(canForceMate(state, state.turn, puzzle.mateIn - 1)).toBe(false);
      }
    }
  });
});
