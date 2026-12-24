import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import {
  idx,
  squareName,
  type ChessState,
  type Color,
  type Move,
  type Piece,
  type PieceType,
} from "../../server/src/chess";

export const PIECE_GLYPH: Record<PieceType, string> = {
  k: "♚",
  q: "♛",
  r: "♜",
  b: "♝",
  n: "♞",
  p: "♟",
};

export const PIECE_NAME: Record<PieceType, string> = {
  k: "الملك",
  q: "الملكة",
  r: "القلعة",
  b: "الفيل",
  n: "الحصان",
  p: "البيدق",
};

export function PieceGlyph({ piece, className }: { piece: Piece; className?: string }) {
  const white = piece.color === "w";
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        color: white ? "#fafafa" : "#171512",
        textShadow: white
          ? "0 1px 2px rgba(0,0,0,.85), 0 0 2px rgba(0,0,0,.9), 1px 0 0 rgba(0,0,0,.55), -1px 0 0 rgba(0,0,0,.55)"
          : "0 1px 1px rgba(255,255,255,.45), 0 0 2px rgba(255,255,255,.35)",
        lineHeight: 1,
        userSelect: "none",
      }}
    >
      {PIECE_GLYPH[piece.type]}
    </span>
  );
}

interface BoardProps {
  state: ChessState;
  orientation: Color;
  selected?: number | null;
  legalTargets?: Move[];
  lastMove?: { from: number; to: number } | null;
  checkSquare?: number | null;
  hintSquare?: number | null;
  bestMove?: { from: number; to: number } | null;
  onSquare?: (square: number) => void;
  coordinates?: boolean;
  /** رقعة مصغّرة للعرض فقط داخل زر: تخفيها عن قارئ الشاشة */
  decorative?: boolean;
}

/** مربع رقعة: زر عند اللعب، وعنصر عادي عند العرض فقط حتى لا تتداخل الأزرار. */
function SquareCell({
  interactive,
  decorative,
  label,
  onClick,
  style,
  children,
}: {
  interactive: boolean;
  decorative: boolean;
  label: string;
  onClick?: () => void;
  style: CSSProperties;
  children: ReactNode;
}) {
  const className = "relative flex items-center justify-center p-0";
  if (interactive) {
    return (
      <button
        type="button"
        role="gridcell"
        aria-label={label}
        onClick={onClick}
        className={className}
        style={style}
      >
        {children}
      </button>
    );
  }
  return (
    <div
      role={decorative ? undefined : "gridcell"}
      aria-label={decorative ? undefined : label}
      className={className}
      style={style}
    >
      {children}
    </div>
  );
}

export function Board({
  state,
  orientation,
  selected = null,
  legalTargets = [],
  lastMove = null,
  checkSquare = null,
  hintSquare = null,
  bestMove = null,
  onSquare,
  coordinates = true,
  decorative = false,
}: BoardProps) {
  const ranks = orientation === "w" ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const files = orientation === "w" ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const targetMap = new Map(legalTargets.map((m) => [m.to, m]));

  return (
    <div dir="ltr" className="board-frame w-full select-none" aria-hidden={decorative || undefined}>
      <div
        className="board-inner grid w-full grid-cols-8 grid-rows-8"
        style={{ aspectRatio: "1 / 1" }}
        role={decorative ? undefined : "grid"}
        aria-label={decorative ? undefined : "رقعة الشطرنج"}
      >
        {ranks.map((rank) =>
          files.map((file) => {
            const square = idx(file, rank);
            const piece = state.board[square];
            const light = (file + rank) % 2 === 0;
            const isLast = lastMove && (lastMove.from === square || lastMove.to === square);
            const isSelected = selected === square;
            const target = targetMap.get(square);
            const isCheck = checkSquare === square;
            const isHint = hintSquare === square;
            const isBest = bestMove && (bestMove.from === square || bestMove.to === square);
            const label = piece
              ? `${squareName(square)} ${piece.color === "w" ? "أبيض" : "أسود"} ${PIECE_NAME[piece.type]}`
              : squareName(square);
            return (
              <SquareCell
                key={square}
                interactive={Boolean(onSquare)}
                decorative={decorative}
                label={label}
                onClick={onSquare ? () => onSquare(square) : undefined}
                style={{
                  background: light ? "#f0d9b5" : "#b58863",
                  minHeight: 0,
                  cursor: onSquare ? "pointer" : "default",
                }}
              >
                {isLast && <span className="absolute inset-0" style={{ background: "rgba(255,205,84,.55)" }} />}
                {isSelected && <span className="absolute inset-0" style={{ background: "rgba(224,170,85,.55)", boxShadow: "inset 0 0 0 3px rgba(255,240,205,.9)" }} />}
                {isBest && (
                  <span
                    className="absolute inset-0"
                    style={{ boxShadow: "inset 0 0 0 4px rgba(217,164,65,.9)", background: "rgba(217,164,65,.25)" }}
                  />
                )}
                {isHint && (
                  <span className="absolute inset-0" style={{ boxShadow: "inset 0 0 0 4px rgba(234,179,8,.95)" }} />
                )}
                {isCheck && (
                  <span
                    className="absolute inset-0"
                    style={{ background: "radial-gradient(circle, rgba(224,60,60,.95) 25%, rgba(224,60,60,.25) 70%, transparent 75%)" }}
                  />
                )}
                {target && !target.captured && (
                  <span
                    className="absolute rounded-full"
                    style={{
                      width: "32%",
                      height: "32%",
                      background: "radial-gradient(circle at 35% 30%, rgba(255,240,205,.5), rgba(62,39,18,.38) 70%)",
                      boxShadow: "inset 0 1px 2px rgba(255,255,255,.5), 0 1px 3px rgba(0,0,0,.25)",
                    }}
                  />
                )}
                {target && target.captured && (
                  <span
                    className="absolute inset-[3%] rounded-full"
                    style={{ border: "5px solid rgba(62,39,18,.35)" }}
                  />
                )}
                {piece && (
                  <PieceGlyph
                    piece={piece}
                    className="piece-glyph relative z-10"
                  />
                )}
                {coordinates && file === files[0] && (
                  <span
                    className="absolute top-[2px] left-[3px] text-[10px] font-bold"
                    style={{ color: light ? "#b58863" : "#f0d9b5" }}
                  >
                    {8 - rank}
                  </span>
                )}
                {coordinates && rank === ranks[7] && (
                  <span
                    className="absolute right-[3px] bottom-[1px] text-[10px] font-bold"
                    style={{ color: light ? "#b58863" : "#f0d9b5" }}
                  >
                    {"abcdefgh"[file]}
                  </span>
                )}
              </SquareCell>
            );
          }),
        )}
      </div>
    </div>
  );
}

export function PromotionPicker({
  color,
  onPick,
  onCancel,
}: {
  color: Color;
  onPick: (type: PieceType) => void;
  onCancel: () => void;
}) {
  const options: PieceType[] = ["q", "r", "b", "n"];
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 px-6 backdrop-blur-md" role="dialog" aria-label="ترقية البيدق">
      <div className="glass-panel pop-in w-full max-w-sm p-5 text-center">
        <p className="mb-4 text-lg font-bold">رقِّ البيدق إلى:</p>
        <div className="grid grid-cols-4 gap-2" dir="ltr">
          {options.map((type) => (
            <button
              key={type}
              type="button"
              aria-label={PIECE_NAME[type]}
              onClick={() => onPick(type)}
              className="btn-card flex min-h-20 flex-col items-center justify-center gap-1 py-2"
            >
              <PieceGlyph piece={{ type, color }} className="text-5xl" />
              <span className="text-sm font-bold">{PIECE_NAME[type]}</span>
            </button>
          ))}
        </div>
        <button type="button" onClick={onCancel} className="btn-card mt-4 px-6 py-2 font-semibold">
          إلغاء
        </button>
      </div>
    </div>
  );
}

/** قطع مأخوذة: يعرض ما أخذه لاعب من خصمه مع فرق المادة. */
export function CapturedRow({
  state,
  byColor,
}: {
  state: ChessState;
  byColor: Color;
}) {
  const initial: Record<PieceType, number> = { p: 8, n: 2, b: 2, r: 2, q: 1, k: 1 };
  const values: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const enemy: Color = byColor === "w" ? "b" : "w";
  const present: Record<PieceType, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  let myMaterial = 0;
  let enemyMaterial = 0;
  for (const p of state.board) {
    if (!p) continue;
    if (p.color === enemy) {
      present[p.type] += 1;
      enemyMaterial += values[p.type];
    } else {
      myMaterial += values[p.type];
    }
  }
  const captured: PieceType[] = [];
  (["q", "r", "b", "n", "p"] as PieceType[]).forEach((type) => {
    const missing = Math.max(0, initial[type] - present[type]);
    for (let i = 0; i < missing; i++) captured.push(type);
  });
  const diff = myMaterial - enemyMaterial;
  return (
    <div className="flex min-h-6 items-center gap-1" dir="ltr" aria-label="القطع المأخوذة">
      {captured.map((type, i) => (
        <PieceGlyph key={i} piece={{ type, color: enemy }} className="-ml-1 text-xl first:ml-0" />
      ))}
      {diff > 0 && <span className="ml-1 text-sm font-bold text-[var(--dim)]">+{diff}</span>}
    </div>
  );
}

export function MoveList({
  sans,
  activePly,
  onPick,
}: {
  sans: string[];
  activePly?: number;
  onPick?: (ply: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (activePly !== undefined && activePly >= 0) {
      el.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
    } else if (!onPick) {
      el.scrollTop = el.scrollHeight;
    }
  }, [sans.length, activePly, onPick]);
  const rows: { no: number; white?: string; black?: string }[] = [];
  sans.forEach((san, i) => {
    const no = Math.floor(i / 2);
    if (!rows[no]) rows[no] = { no: no + 1 };
    if (i % 2 === 0) rows[no]!.white = san;
    else rows[no]!.black = san;
  });
  if (rows.length === 0) {
    return <p className="py-3 text-center text-sm text-[var(--dim)]">لم تبدأ النقلات بعد</p>;
  }
  return (
    <div ref={listRef} dir="ltr" className="move-list max-h-44 overflow-y-auto px-3 py-2">
      <ol className="grid grid-cols-1 gap-y-0.5 text-[15px]">
        {rows.map((row) => (
          <li key={row.no} className="grid grid-cols-[2.2rem_1fr_1fr] items-center">
            <span className="text-[var(--dim)]">{row.no}.</span>
            {(["white", "black"] as const).map((side, j) => {
              const ply = (row.no - 1) * 2 + j;
              const san = row[side];
              if (!san) return <span key={side} />;
              const active = activePly === ply;
              return onPick ? (
                <button
                  key={side}
                  type="button"
                  onClick={() => onPick(ply)}
                  aria-label={`النقلة ${ply + 1}: ${san}`}
                  data-active={active || undefined}
                  className={`move-chip px-2.5 py-0.5 text-left font-semibold ${active ? "chip-selected" : ""}`}
                >
                  {san}
                </button>
              ) : (
                <span key={side} className="px-2 py-0.5 font-semibold">
                  {san}
                </span>
              );
            })}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** تأكيد صريح قبل إجراء لا يمكن التراجع عنه (استسلام/تصفير/إلغاء) */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
  pending = false,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  pending?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-6 backdrop-blur-md"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="glass-panel pop-in w-full max-w-sm p-6 text-center">
        <p className="text-xl font-extrabold">{title}</p>
        <p className="mt-2 text-[var(--dim)]">{body}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className="btn-danger min-h-12 px-4 py-3 text-base"
          >
            {confirmLabel}
          </button>
          <button
            type="button"
            onClick={onCancel}
            autoFocus
            className="btn-card min-h-12 px-4 py-3 text-base font-bold"
          >
            إلغاء، أكمل
          </button>
        </div>
      </div>
    </div>
  );
}
