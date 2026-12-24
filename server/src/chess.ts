// محرك شطرنج أصلي: توليد النقلات القانونية، التقييم، والبحث عن أفضل نقلة.
// اللوحة 64 مربعاً: 0 = a8 ... 63 = h1.

export type Color = "w" | "b";
export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";
export interface Piece {
  type: PieceType;
  color: Color;
}
export interface Castling {
  K: boolean;
  Q: boolean;
  k: boolean;
  q: boolean;
}
export interface ChessState {
  board: (Piece | null)[];
  turn: Color;
  castling: Castling;
  ep: number | null; // مربع الأخذ بالتجاوز
  halfmove: number;
  fullmove: number;
}
export interface Move {
  from: number;
  to: number;
  piece: PieceType;
  captured: PieceType | null;
  promotion: PieceType | null;
  castle: "K" | "Q" | "k" | "q" | null;
  epCapture: boolean;
  doublePush: boolean;
}

export const opposite = (c: Color): Color => (c === "w" ? "b" : "w");
export const fileOf = (i: number) => i % 8;
export const rankOf = (i: number) => Math.floor(i / 8); // 0 = الصف الثامن
export const idx = (file: number, rank: number) => rank * 8 + file;
export const inBoard = (file: number, rank: number) => file >= 0 && file < 8 && rank >= 0 && rank < 8;
export const squareName = (i: number) => "abcdefgh"[fileOf(i)] + String(8 - rankOf(i));
export function parseSquare(name: string): number {
  const f = "abcdefgh".indexOf(name[0] ?? "");
  const r = 8 - Number(name[1]);
  return idx(f, r);
}

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export function parseFen(fen: string): ChessState {
  const parts = fen.trim().split(/\s+/);
  const rows = (parts[0] ?? "").split("/");
  const board: (Piece | null)[] = new Array(64).fill(null);
  rows.forEach((row, rank) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
      } else {
        const color: Color = ch === ch.toUpperCase() ? "w" : "b";
        board[idx(file, rank)] = { type: ch.toLowerCase() as PieceType, color };
        file += 1;
      }
    }
  });
  const cast = parts[2] ?? "-";
  return {
    board,
    turn: parts[1] === "b" ? "b" : "w",
    castling: {
      K: cast.includes("K"),
      Q: cast.includes("Q"),
      k: cast.includes("k"),
      q: cast.includes("q"),
    },
    ep: parts[3] && parts[3] !== "-" ? parseSquare(parts[3]) : null,
    halfmove: Number(parts[4] ?? 0) || 0,
    fullmove: Number(parts[5] ?? 1) || 1,
  };
}

export function toFen(s: ChessState): string {
  const rows: string[] = [];
  for (let rank = 0; rank < 8; rank++) {
    let row = "";
    let empty = 0;
    for (let file = 0; file < 8; file++) {
      const p = s.board[idx(file, rank)];
      if (!p) {
        empty += 1;
      } else {
        if (empty) row += String(empty);
        empty = 0;
        row += p.color === "w" ? p.type.toUpperCase() : p.type;
      }
    }
    if (empty) row += String(empty);
    rows.push(row);
  }
  const cast =
    (s.castling.K ? "K" : "") + (s.castling.Q ? "Q" : "") + (s.castling.k ? "k" : "") + (s.castling.q ? "q" : "") || "-";
  return `${rows.join("/")} ${s.turn} ${cast} ${s.ep === null ? "-" : squareName(s.ep)} ${s.halfmove} ${s.fullmove}`;
}

/** مفتاح الوضعية لتكرار النقلات (بدون عدّادات). */
export function positionKey(s: ChessState): string {
  return toFen(s).split(" ").slice(0, 4).join(" ");
}

const KNIGHT_DELTAS: [number, number][] = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const KING_DELTAS: [number, number][] = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];
const BISHOP_DIRS: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ROOK_DIRS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export function isAttacked(s: ChessState, square: number, by: Color): boolean {
  const f = fileOf(square);
  const r = rankOf(square);
  // بيادق: البيدق الأبيض يهاجم للأعلى (رتبة أصغر)، فيوجد أسفل المربع المستهدف.
  const pawnRank = by === "w" ? r + 1 : r - 1;
  for (const df of [-1, 1]) {
    if (inBoard(f + df, pawnRank)) {
      const p = s.board[idx(f + df, pawnRank)];
      if (p && p.color === by && p.type === "p") return true;
    }
  }
  for (const [df, dr] of KNIGHT_DELTAS) {
    if (inBoard(f + df, r + dr)) {
      const p = s.board[idx(f + df, r + dr)];
      if (p && p.color === by && p.type === "n") return true;
    }
  }
  for (const [df, dr] of KING_DELTAS) {
    if (inBoard(f + df, r + dr)) {
      const p = s.board[idx(f + df, r + dr)];
      if (p && p.color === by && p.type === "k") return true;
    }
  }
  const slide = (dirs: [number, number][], types: PieceType[]) => {
    for (const [df, dr] of dirs) {
      let nf = f + df;
      let nr = r + dr;
      while (inBoard(nf, nr)) {
        const p = s.board[idx(nf, nr)];
        if (p) {
          if (p.color === by && types.includes(p.type)) return true;
          break;
        }
        nf += df;
        nr += dr;
      }
    }
    return false;
  };
  return slide(BISHOP_DIRS, ["b", "q"]) || slide(ROOK_DIRS, ["r", "q"]);
}

export function kingSquare(s: ChessState, color: Color): number {
  for (let i = 0; i < 64; i++) {
    const p = s.board[i];
    if (p && p.type === "k" && p.color === color) return i;
  }
  return -1;
}

export function inCheck(s: ChessState, color: Color): boolean {
  const k = kingSquare(s, color);
  return k >= 0 && isAttacked(s, k, opposite(color));
}

function mkMove(
  from: number,
  to: number,
  piece: PieceType,
  captured: PieceType | null,
  extra?: Partial<Move>,
): Move {
  return {
    from,
    to,
    piece,
    captured,
    promotion: null,
    castle: null,
    epCapture: false,
    doublePush: false,
    ...extra,
  };
}

function pseudoMoves(s: ChessState, color: Color): Move[] {
  const moves: Move[] = [];
  for (let i = 0; i < 64; i++) {
    const p = s.board[i];
    if (!p || p.color !== color) continue;
    const f = fileOf(i);
    const r = rankOf(i);
    if (p.type === "p") {
      const dir = color === "w" ? -1 : 1;
      const startRank = color === "w" ? 6 : 1;
      const promoRank = color === "w" ? 0 : 7;
      const oneR = r + dir;
      if (inBoard(f, oneR) && !s.board[idx(f, oneR)]) {
        if (oneR === promoRank) {
          for (const promo of ["q", "r", "b", "n"] as PieceType[]) {
            moves.push(mkMove(i, idx(f, oneR), "p", null, { promotion: promo }));
          }
        } else {
          moves.push(mkMove(i, idx(f, oneR), "p", null));
          const twoR = r + dir * 2;
          if (r === startRank && !s.board[idx(f, twoR)]) {
            moves.push(mkMove(i, idx(f, twoR), "p", null, { doublePush: true }));
          }
        }
      }
      for (const df of [-1, 1]) {
        const nf = f + df;
        const nr = r + dir;
        if (!inBoard(nf, nr)) continue;
        const target = idx(nf, nr);
        const tp = s.board[target];
        if (tp && tp.color !== color) {
          if (nr === promoRank) {
            for (const promo of ["q", "r", "b", "n"] as PieceType[]) {
              moves.push(mkMove(i, target, "p", tp.type, { promotion: promo }));
            }
          } else {
            moves.push(mkMove(i, target, "p", tp.type));
          }
        } else if (!tp && s.ep === target) {
          moves.push(mkMove(i, target, "p", "p", { epCapture: true }));
        }
      }
    } else if (p.type === "n" || p.type === "k") {
      const deltas = p.type === "n" ? KNIGHT_DELTAS : KING_DELTAS;
      for (const [df, dr] of deltas) {
        const nf = f + df;
        const nr = r + dr;
        if (!inBoard(nf, nr)) continue;
        const tp = s.board[idx(nf, nr)];
        if (!tp) moves.push(mkMove(i, idx(nf, nr), p.type, null));
        else if (tp.color !== color) moves.push(mkMove(i, idx(nf, nr), p.type, tp.type));
      }
      if (p.type === "k") {
        const home = color === "w" ? 7 : 0;
        const enemy = opposite(color);
        if (r === home && f === 4 && !inCheck(s, color)) {
          const tryCastle = (
            right: boolean,
            rookFile: number,
            emptyFiles: number[],
            safeFiles: number[],
            kingTo: number,
            tag: Move["castle"],
          ) => {
            if (!right) return;
            const rook = s.board[idx(rookFile, home)];
            if (!rook || rook.type !== "r" || rook.color !== color) return;
            for (const ef of emptyFiles) if (s.board[idx(ef, home)]) return;
            for (const sf of safeFiles) if (isAttacked(s, idx(sf, home), enemy)) return;
            moves.push(mkMove(i, idx(kingTo, home), "k", null, { castle: tag }));
          };
          if (color === "w") {
            tryCastle(s.castling.K, 7, [5, 6], [5, 6], 6, "K");
            tryCastle(s.castling.Q, 0, [1, 2, 3], [3, 2], 2, "Q");
          } else {
            tryCastle(s.castling.k, 7, [5, 6], [5, 6], 6, "k");
            tryCastle(s.castling.q, 0, [1, 2, 3], [3, 2], 2, "q");
          }
        }
      }
    } else {
      const dirs = p.type === "b" ? BISHOP_DIRS : p.type === "r" ? ROOK_DIRS : [...BISHOP_DIRS, ...ROOK_DIRS];
      for (const [df, dr] of dirs) {
        let nf = f + df;
        let nr = r + dr;
        while (inBoard(nf, nr)) {
          const tp = s.board[idx(nf, nr)];
          if (!tp) {
            moves.push(mkMove(i, idx(nf, nr), p.type, null));
          } else {
            if (tp.color !== color) moves.push(mkMove(i, idx(nf, nr), p.type, tp.type));
            break;
          }
          nf += df;
          nr += dr;
        }
      }
    }
  }
  return moves;
}

export function applyMove(s: ChessState, m: Move): ChessState {
  const board = s.board.slice();
  const piece = board[m.from];
  if (!piece) return s;
  board[m.from] = null;
  if (m.epCapture) {
    board[idx(fileOf(m.to), rankOf(m.from))] = null;
  }
  board[m.to] = m.promotion ? { type: m.promotion, color: piece.color } : piece;
  if (m.castle) {
    const home = piece.color === "w" ? 7 : 0;
    if (m.castle === "K" || m.castle === "k") {
      board[idx(5, home)] = board[idx(7, home)] ?? null;
      board[idx(7, home)] = null;
    } else {
      board[idx(3, home)] = board[idx(0, home)] ?? null;
      board[idx(0, home)] = null;
    }
  }
  const castling = { ...s.castling };
  if (piece.type === "k") {
    if (piece.color === "w") {
      castling.K = false;
      castling.Q = false;
    } else {
      castling.k = false;
      castling.q = false;
    }
  }
  const rookHomes: [number, keyof Castling][] = [
    [idx(7, 7), "K"],
    [idx(0, 7), "Q"],
    [idx(7, 0), "k"],
    [idx(0, 0), "q"],
  ];
  for (const [sq, key] of rookHomes) {
    if (m.from === sq || m.to === sq) castling[key] = false;
  }
  return {
    board,
    turn: opposite(s.turn),
    castling,
    ep: m.doublePush ? idx(fileOf(m.from), (rankOf(m.from) + rankOf(m.to)) / 2) : null,
    halfmove: piece.type === "p" || m.captured ? 0 : s.halfmove + 1,
    fullmove: s.turn === "b" ? s.fullmove + 1 : s.fullmove,
  };
}

export function legalMoves(s: ChessState, color: Color = s.turn): Move[] {
  const probe: ChessState = color === s.turn ? s : { ...s, turn: color };
  return pseudoMoves(probe, color).filter((m) => {
    const next = applyMove(probe, m);
    return !inCheck(next, color);
  });
}

export type GameStatus =
  | { kind: "playing"; check: boolean }
  | { kind: "checkmate"; winner: Color }
  | { kind: "stalemate" }
  | { kind: "draw"; reason: "fifty" | "material" | "repetition" };

export function insufficientMaterial(s: ChessState): boolean {
  const pieces: { type: PieceType; color: Color; square: number }[] = [];
  s.board.forEach((p, i) => {
    if (p && p.type !== "k") pieces.push({ type: p.type, color: p.color, square: i });
  });
  if (pieces.length === 0) return true;
  if (pieces.length === 1) return pieces[0]?.type === "b" || pieces[0]?.type === "n";
  if (pieces.length === 2 && pieces.every((p) => p.type === "b")) {
    const [a, b] = pieces;
    if (a && b && a.color !== b.color) {
      const colorOf = (sq: number) => (fileOf(sq) + rankOf(sq)) % 2;
      return colorOf(a.square) === colorOf(b.square);
    }
  }
  return false;
}

export function gameStatus(s: ChessState): GameStatus {
  const moves = legalMoves(s);
  const check = inCheck(s, s.turn);
  if (moves.length === 0) {
    if (check) return { kind: "checkmate", winner: opposite(s.turn) };
    return { kind: "stalemate" };
  }
  if (s.halfmove >= 100) return { kind: "draw", reason: "fifty" };
  if (insufficientMaterial(s)) return { kind: "draw", reason: "material" };
  return { kind: "playing", check };
}

export function moveToUci(m: Move): string {
  return squareName(m.from) + squareName(m.to) + (m.promotion ?? "");
}

export function findLegalMove(s: ChessState, uci: string): Move | null {
  const from = parseSquare(uci.slice(0, 2));
  const to = parseSquare(uci.slice(2, 4));
  const promo = uci[4] as PieceType | undefined;
  return (
    legalMoves(s).find((m) => m.from === from && m.to === to && (m.promotion ?? undefined) === promo) ?? null
  );
}

const SAN_LETTER: Record<PieceType, string> = { p: "", n: "N", b: "B", r: "R", q: "Q", k: "K" };

export function moveToSan(s: ChessState, m: Move): string {
  let san: string;
  if (m.castle === "K" || m.castle === "k") san = "O-O";
  else if (m.castle === "Q" || m.castle === "q") san = "O-O-O";
  else if (m.piece === "p") {
    san = m.captured ? "abcdefgh"[fileOf(m.from)] + "x" + squareName(m.to) : squareName(m.to);
    if (m.promotion) san += "=" + SAN_LETTER[m.promotion];
  } else {
    const rivals = legalMoves(s).filter(
      (x) => x.piece === m.piece && x.to === m.to && x.from !== m.from,
    );
    let disamb = "";
    if (rivals.length > 0) {
      const sameFile = rivals.some((x) => fileOf(x.from) === fileOf(m.from));
      const sameRank = rivals.some((x) => rankOf(x.from) === rankOf(m.from));
      if (!sameFile) disamb = "abcdefgh"[fileOf(m.from)] ?? "";
      else if (!sameRank) disamb = String(8 - rankOf(m.from));
      else disamb = squareName(m.from);
    }
    san = SAN_LETTER[m.piece] + disamb + (m.captured ? "x" : "") + squareName(m.to);
  }
  const next = applyMove(s, m);
  const status = gameStatus(next);
  if (status.kind === "checkmate") san += "#";
  else if (inCheck(next, next.turn)) san += "+";
  return san;
}

// ---------- التقييم والبحث ----------

export const PIECE_VALUE: Record<PieceType, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// جداول مواقع القطع من منظور الأبيض (الصف الثامن أولاً)
const PST: Record<PieceType, number[]> = {
  p: [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0,
  ],
  n: [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
  ],
  b: [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
  ],
  r: [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 5, 5, 0, 0, 0,
  ],
  q: [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, 0,
    -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
  ],
  k: [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 30, 10, 0, 0, 10, 30, 20,
  ],
};

/** التقييم بالسنتي بيدق من منظور الأبيض. */
export function evaluate(s: ChessState): number {
  let score = 0;
  for (let i = 0; i < 64; i++) {
    const p = s.board[i];
    if (!p) continue;
    const table = PST[p.type];
    const pst = p.color === "w" ? (table[i] ?? 0) : (table[idx(fileOf(i), 7 - rankOf(i))] ?? 0);
    const value = PIECE_VALUE[p.type] + pst;
    score += p.color === "w" ? value : -value;
  }
  return score;
}

const MATE_SCORE = 100000;

function orderMoves(moves: Move[]): Move[] {
  return moves.sort((a, b) => {
    const score = (m: Move) =>
      (m.captured ? 10 * PIECE_VALUE[m.captured] - PIECE_VALUE[m.piece] / 10 : 0) +
      (m.promotion ? PIECE_VALUE[m.promotion] : 0);
    return score(b) - score(a);
  });
}

function quiescence(s: ChessState, alpha: number, beta: number, ply: number): number {
  const standPat = (s.turn === "w" ? 1 : -1) * evaluate(s);
  if (ply >= 8) return standPat;
  if (standPat >= beta) return beta;
  if (standPat > alpha) alpha = standPat;
  const captures = orderMoves(legalMoves(s).filter((m) => m.captured || m.promotion));
  for (const m of captures) {
    const score = -quiescence(applyMove(s, m), -beta, -alpha, ply + 1);
    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function negamax(s: ChessState, depth: number, alpha: number, beta: number, ply: number): number {
  if (s.halfmove >= 100 || insufficientMaterial(s)) return 0;
  if (depth <= 0) return quiescence(s, alpha, beta, ply);
  const moves = orderMoves(legalMoves(s));
  if (moves.length === 0) {
    return inCheck(s, s.turn) ? -MATE_SCORE + ply : 0;
  }
  let best = -Infinity;
  for (const m of moves) {
    const score = -negamax(applyMove(s, m), depth - 1, -beta, -alpha, ply + 1);
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

export interface SearchResult {
  move: Move | null;
  /** النتيجة بالسنتي بيدق من منظور صاحب الدور */
  score: number;
  scored: { move: Move; score: number }[];
}

export function searchBest(s: ChessState, depth: number): SearchResult {
  const moves = orderMoves(legalMoves(s));
  if (moves.length === 0) {
    return { move: null, score: inCheck(s, s.turn) ? -MATE_SCORE : 0, scored: [] };
  }
  const scored = moves.map((m) => ({
    move: m,
    score: -negamax(applyMove(s, m), depth - 1, -Infinity, Infinity, 1),
  }));
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  return { move: top?.move ?? null, score: top?.score ?? 0, scored };
}

/** تقييم وضعية من منظور صاحب الدور بعمق معين (لتحليل المباراة). */
export function evaluateForTurn(s: ChessState, depth: number): number {
  return searchBest(s, depth).score;
}

/** هل يقدر المهاجم يفرض كش مات خلال عدد نقلات معين (نقلات المهاجم)؟ */
export function canForceMate(s: ChessState, attacker: Color, movesLeft: number): boolean {
  if (movesLeft <= 0) return false;
  if (s.turn === attacker) {
    return legalMoves(s).some((m) => {
      const next = applyMove(s, m);
      const status = gameStatus(next);
      if (status.kind === "checkmate") return true;
      if (status.kind !== "playing") return false;
      return movesLeft > 1 && canForceMate(next, attacker, movesLeft - 1);
    });
  }
  const replies = legalMoves(s);
  if (replies.length === 0) return false;
  return replies.every((m) => canForceMate(applyMove(s, m), attacker, movesLeft));
}

/** دفاع الخصم الذي يؤخر المات أكثر ما يمكن في لغز. */
export function bestDefense(s: ChessState, attacker: Color, movesLeft: number): Move | null {
  const replies = legalMoves(s);
  if (replies.length === 0) return null;
  // فضّل الدفاع الذي يمنع المات إن وجد، وإلا أي دفاع (كلها تؤدي للمات)
  const escaping = replies.find((m) => !canForceMate(applyMove(s, m), attacker, movesLeft));
  if (escaping) return escaping;
  const captures = replies.filter((m) => m.captured);
  return captures[0] ?? replies[0] ?? null;
}

export function isMateScore(score: number): boolean {
  return Math.abs(score) > MATE_SCORE - 1000;
}

/** تحويل نتيجة البحث لنص عربي: +1.5 أو «مات في ٣». */
export function formatScore(scoreForWhite: number): string {
  if (isMateScore(scoreForWhite)) {
    const plies = MATE_SCORE - Math.abs(scoreForWhite);
    const moves = Math.ceil(plies / 2);
    return scoreForWhite > 0 ? `مات في ${moves}` : `مات عليك في ${moves}`;
  }
  const pawns = scoreForWhite / 100;
  return (pawns >= 0 ? "+" : "") + pawns.toFixed(1);
}
