import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, desc, eq, isNull, lt, ne } from "drizzle-orm";
import { hashPassword, hashToken, newSessionToken, verifyPassword } from "./auth";
import { ELO_START, eloNext, ratingWindow } from "./elo";
import * as schema from "./schema";
import {
  START_FEN,
  applyMove,
  findLegalMove,
  gameStatus,
  moveToSan,
  parseFen,
  positionKey,
  toFen,
  type ChessState,
  type Color,
} from "./chess";
import { PUZZLES } from "./puzzleCatalog";

// نقطة بداية ملف جديد: Elo من ١٠٠ لكل فئة، والألغاز من ١٠٠٥.
const INITIAL = { rapid: 100, blitz: 100, bullet: 100, puzzleRating: 1005 };
const COMPUTER_RATING = { easy: 400, medium: 800, hard: 1300 } as const;
// أوقات اللعب المسموحة فقط، مفروضة خلفياً مهما أرسل العميل.
const timeMinutesSchema = z.union([
  z.literal(1),
  z.literal(3),
  z.literal(5),
  z.literal(10),
  z.literal(30),
]);
const uciSchema = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
const WAITING_TTL_MS = 30 * 60 * 1000;
const ONLINE_WINDOW_MS = 20 * 1000;
const ABSENCE_CLAIM_MS = 2 * 60 * 1000;
// حد محاولات الانضمام الفاشلة (ذاكرة العملية) ضد تخمين الرموز
const failedJoins: number[] = [];
function noteFailedJoin(): boolean {
  const now = Date.now();
  while (failedJoins.length > 0 && now - (failedJoins[0] ?? 0) > 10 * 60 * 1000) failedJoins.shift();
  failedJoins.push(now);
  return failedJoins.length > 60;
}

// ===== الحسابات والمطابقة =====
// Elo في elo.ts: البداية والحد الأدنى ١٠٠، وK-factor موثق هناك.
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const QUEUE_FRESH_MS = 20 * 1000;

/** تطبيع اسم المستخدم قبل فحص التفرد: NFKC، حذف محارف خفية، وحروف صغيرة. */
function normalizeUsername(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[​-‏‪-‮﻿]/g, "")
    .trim()
    .toLowerCase();
}

const RESERVED_USERNAMES = new Set([
  "admin",
  "administrator",
  "checkmate",
  "checkmate.net",
  "system",
  "moderator",
  "mod",
  "support",
  "root",
  "official",
  "stockfish",
  "مشرف",
  "الإدارة",
  "الدعم",
]);

function usernameProblem(username: string): string | null {
  const normalized = normalizeUsername(username);
  if (normalized.length < 3 || normalized.length > 20) {
    return "اسم المستخدم من ٣ إلى ٢٠ حرفاً.";
  }
  if (!/^[\p{L}\p{N}_.-]+$/u.test(normalized)) {
    return "اسم المستخدم حروف وأرقام و( _ . - ) فقط، بدون مسافات.";
  }
  if (
    RESERVED_USERNAMES.has(normalized) ||
    normalized.includes("admin") ||
    normalized.includes("checkmate")
  ) {
    return "هذا الاسم محجوز، اختر اسماً ثانياً.";
  }
  return null;
}

function passwordProblem(password: string): string | null {
  if (password.length < 8) return "كلمة المرور ٨ خانات على الأقل.";
  if (!/\p{L}/u.test(password) || !/\p{N}/u.test(password)) {
    return "كلمة المرور تحتاج حرفاً ورقماً على الأقل.";
  }
  return null;
}

type AccountRow = typeof schema.accounts.$inferSelect;

const accountSchema = z.object({
  id: z.number(),
  username: z.string(),
  rapid: z.number(),
  blitz: z.number(),
  bullet: z.number(),
  puzzleRating: z.number(),
  wins: z.number(),
  losses: z.number(),
  draws: z.number(),
  createdAt: z.string(),
});

function publicAccount(row: AccountRow): z.infer<typeof accountSchema> {
  return {
    id: row.id,
    username: row.username,
    rapid: row.rapid,
    blitz: row.blitz,
    bullet: row.bullet,
    puzzleRating: row.puzzleRating,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
    createdAt: row.createdAt.toISOString(),
  };
}

async function createSession(ctx: Ctx, accountId: number): Promise<string> {
  const token = newSessionToken();
  const db = ctx.db<typeof schema>();
  await db.insert(schema.sessions).values({
    accountId,
    tokenHash: await hashToken(token),
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

/** يتحقق من توكن الجلسة ويرجع الحساب، أو null إن كان التوكن منتهياً/غير صحيح. */
async function authAccount(ctx: Ctx, sessionToken: string | undefined): Promise<AccountRow | null> {
  if (!sessionToken) return null;
  const db = ctx.db<typeof schema>();
  const sessions = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, await hashToken(sessionToken)));
  const session = sessions[0];
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, session.id));
    return null;
  }
  const accounts = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, session.accountId));
  const account = accounts[0];
  if (!account) return null;
  if (!account.lastSeenAt || Date.now() - account.lastSeenAt > 60 * 60 * 1000) {
    await db
      .update(schema.accounts)
      .set({ lastSeenAt: Date.now() })
      .where(eq(schema.accounts.id, account.id));
  }
  return account;
}

async function requireAccount(ctx: Ctx, sessionToken: string): Promise<AccountRow> {
  const account = await authAccount(ctx, sessionToken);
  if (!account) throw new Error("جلستك انتهت، سجل دخولك مرة ثانية.");
  return account;
}

// حد محاولات تسجيل الدخول الفاشلة لكل اسم مستخدم
const failedLogins = new Map<string, number[]>();
function loginBlocked(usernameLower: string): boolean {
  const now = Date.now();
  const list = (failedLogins.get(usernameLower) ?? []).filter((t) => now - t < 10 * 60 * 1000);
  failedLogins.set(usernameLower, list);
  return list.length >= 10;
}
function noteFailedLogin(usernameLower: string) {
  const list = failedLogins.get(usernameLower) ?? [];
  list.push(Date.now());
  failedLogins.set(usernameLower, list);
}

/** يعيد تشغيل النقلات ويتحقق من قانونيتها، ويرجع SAN أو null عند أول نقلة فاسدة. */
function replaySans(moves: string[], startFen: string = START_FEN): string[] | null {
  let state = parseFen(startFen);
  const sans: string[] = [];
  for (const uci of moves) {
    const move = findLegalMove(state, uci);
    if (!move) return null;
    sans.push(moveToSan(state, move));
    state = applyMove(state, move);
  }
  return sans;
}

function pgnFor(sans: string[]): string {
  return sans.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san)).join(" ");
}

function parseStoredMoves(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === "string") : [];
  } catch {
    return [];
  }
}

const profileSchema = z.object({
  rapid: z.number(),
  blitz: z.number(),
  bullet: z.number(),
  puzzleRating: z.number(),
  wins: z.number(),
  losses: z.number(),
  draws: z.number(),
});

async function ensureProfile(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.profile).where(eq(schema.profile.id, 1));
  const existing = rows[0];
  if (existing) return existing;
  const [created] = await db
    .insert(schema.profile)
    .values({ id: 1, ...INITIAL })
    .returning();
  if (!created) throw new Error("تعذر إنشاء ملف اللاعب");
  return created;
}

function publicProfile(row: typeof schema.profile.$inferSelect) {
  return {
    rapid: row.rapid,
    blitz: row.blitz,
    bullet: row.bullet,
    puzzleRating: row.puzzleRating,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
  };
}

function accountProfile(row: AccountRow) {
  return {
    rapid: row.rapid,
    blitz: row.blitz,
    bullet: row.bullet,
    puzzleRating: row.puzzleRating,
    wins: row.wins,
    losses: row.losses,
    draws: row.draws,
  };
}

function categoryFor(minutes: number): "rapid" | "blitz" | "bullet" {
  if (minutes <= 1) return "bullet";
  if (minutes <= 5) return "blitz";
  return "rapid";
}

const matchSchema = z.object({
  code: z.string(),
  fen: z.string(),
  moves: z.array(z.string()),
  sans: z.array(z.string()),
  status: z.enum(["waiting", "active", "finished", "cancelled"]),
  winner: z.enum(["w", "b", "draw"]).nullable(),
  endReason: z.string().nullable(),
  timeMinutes: z.number(),
  whiteMs: z.number(),
  blackMs: z.number(),
  lastMoveAt: z.number(),
  turn: z.enum(["w", "b"]),
  yourColor: z.enum(["w", "b"]).nullable(),
  guestJoined: z.boolean(),
  drawOfferBy: z.enum(["w", "b"]).nullable(),
  expiresAt: z.number().nullable(),
  opponentOnline: z.boolean(),
  moveSeq: z.number(),
  kind: z.enum(["friend", "matchmaking"]),
  whiteUsername: z.string().nullable(),
  blackUsername: z.string().nullable(),
  whiteRating: z.number().nullable(),
  blackRating: z.number().nullable(),
  whiteRatingDelta: z.number().nullable(),
  blackRatingDelta: z.number().nullable(),
});

type MatchRow = typeof schema.onlineMatches.$inferSelect;

function parseMoves(row: MatchRow): string[] {
  try {
    const parsed: unknown = JSON.parse(row.movesJson);
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === "string") : [];
  } catch {
    return [];
  }
}

function sansFor(moves: string[]): string[] {
  let state = parseFen(START_FEN);
  const sans: string[] = [];
  for (const uci of moves) {
    const move = findLegalMove(state, uci);
    if (!move) break;
    sans.push(moveToSan(state, move));
    state = applyMove(state, move);
  }
  return sans;
}

function publicMatch(row: MatchRow, token?: string): z.infer<typeof matchSchema> {
  const moves = parseMoves(row);
  const state = parseFen(row.fen);
  const yourColor: Color | null =
    token && row.whiteToken === token ? "w" : token && row.blackToken === token ? "b" : null;
  return {
    code: row.code,
    fen: row.fen,
    moves,
    sans: sansFor(moves),
    status: row.status,
    winner: row.winner,
    endReason: row.endReason,
    timeMinutes: row.timeMinutes,
    whiteMs: row.whiteMs,
    blackMs: row.blackMs,
    lastMoveAt: row.lastMoveAt,
    turn: state.turn,
    yourColor,
    guestJoined: Boolean(row.whiteToken && row.blackToken),
    drawOfferBy: row.drawOfferBy,
    expiresAt: row.status === "waiting" ? row.expiresAt : null,
    opponentOnline:
      yourColor !== null &&
      Date.now() - ((yourColor === "w" ? row.blackLastSeenAt : row.whiteLastSeenAt) ?? 0) <
        ONLINE_WINDOW_MS,
    moveSeq: moves.length,
    kind: row.kind,
    whiteUsername: row.whiteUsername,
    blackUsername: row.blackUsername,
    whiteRating: row.whiteRatingBefore,
    blackRating: row.blackRatingBefore,
    whiteRatingDelta: row.whiteRatingDelta,
    blackRatingDelta: row.blackRatingDelta,
  };
}

async function loadMatch(ctx: Ctx, code: string): Promise<MatchRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.onlineMatches)
    .where(eq(schema.onlineMatches.code, code.toUpperCase()));
  const row = rows[0];
  if (!row) throw new Error("ما لقينا مباراة بهذا الرمز. تأكد من الرمز وحاول مرة ثانية.");
  // دعوة الانتظار تنتهي بعد ٣٠ دقيقة إن لم ينضم صديق
  if (row.status === "waiting" && row.expiresAt !== null && row.expiresAt < Date.now()) {
    const [expired] = await db
      .update(schema.onlineMatches)
      .set({ status: "cancelled", endReason: "انتهت صلاحية الدعوة", updatedAt: new Date() })
      .where(eq(schema.onlineMatches.id, row.id))
      .returning();
    return expired ?? row;
  }
  return row;
}

function colorForToken(row: MatchRow, token: string): Color {
  if (row.whiteToken === token) return "w";
  if (row.blackToken === token) return "b";
  throw new Error("أنت لست لاعباً في هذه المباراة.");
}

/** هل عند هذا اللون قطع تكفي لكش مات؟ لاحتساب انتهاء الوقت. */
function canMate(state: ChessState, color: Color): boolean {
  let minors = 0;
  for (const p of state.board) {
    if (!p || p.color !== color) continue;
    if (p.type === "p" || p.type === "r" || p.type === "q") return true;
    if (p.type === "b" || p.type === "n") minors += 1;
  }
  return minors >= 2;
}

/**
 * يسجل مباراة أونلاين منتهية في حسابي اللاعبين مرة واحدة فقط:
 * مباريات المطابقة التلقائية مصنفة (Elo)، ومباريات الصديق بالرمز تسجل في السجل دون تقييم.
 */
async function recordMatchForAccounts(ctx: Ctx, row: MatchRow): Promise<MatchRow> {
  if (row.recorded === 1 || !row.winner) return row;
  const sides = [
    { color: "w" as Color, accountId: row.whiteAccountId, username: row.whiteUsername, ratingBefore: row.whiteRatingBefore },
    { color: "b" as Color, accountId: row.blackAccountId, username: row.blackUsername, ratingBefore: row.blackRatingBefore },
  ];
  if (!sides.some((s) => s.accountId)) return row;
  const db = ctx.db<typeof schema>();
  const category = categoryFor(row.timeMinutes);
  const moves = parseMoves(row);
  const sans = replaySans(moves) ?? [];
  const rated = row.kind === "matchmaking" && row.whiteAccountId !== null && row.blackAccountId !== null;
  const deltas: Record<Color, number | null> = { w: null, b: null };

  for (const side of sides) {
    if (!side.accountId) continue;
    const rows = await db.select().from(schema.accounts).where(eq(schema.accounts.id, side.accountId));
    const account = rows[0];
    if (!account) continue;
    const opponent = sides.find((s) => s.color !== side.color);
    const result = row.winner === "draw" ? "draw" : row.winner === side.color ? "win" : "loss";
    let delta = 0;
    if (rated && side.ratingBefore !== null && opponent?.ratingBefore != null) {
      const score = result === "win" ? 1 : result === "draw" ? 0.5 : 0;
      const ratedGames = account.wins + account.losses + account.draws;
      const { next, delta: applied } = eloNext(
        side.ratingBefore,
        opponent.ratingBefore,
        score,
        ratedGames,
      );
      delta = applied;
      deltas[side.color] = delta;
      await db
        .update(schema.accounts)
        .set({
          [category]: next,
          wins: account.wins + (result === "win" ? 1 : 0),
          losses: account.losses + (result === "loss" ? 1 : 0),
          draws: account.draws + (result === "draw" ? 1 : 0),
        })
        .where(eq(schema.accounts.id, account.id));
    } else {
      await db
        .update(schema.accounts)
        .set({
          wins: account.wins + (result === "win" ? 1 : 0),
          losses: account.losses + (result === "loss" ? 1 : 0),
          draws: account.draws + (result === "draw" ? 1 : 0),
        })
        .where(eq(schema.accounts.id, account.id));
    }
    await db.insert(schema.games).values({
      accountId: account.id,
      mode: "online",
      result,
      detail:
        `${row.kind === "matchmaking" ? "أونلاين" : "ضد صديق"} ضد ${opponent?.username ?? "لاعب"} · ${row.timeMinutes} دقائق · ${row.endReason ?? ""}`.trim(),
      movesCount: moves.length,
      movesJson: JSON.stringify(moves),
      pgn: pgnFor(sans),
      playerColor: side.color,
      timeMinutes: row.timeMinutes,
      ratingDelta: delta,
    });
  }

  const [updated] = await db
    .update(schema.onlineMatches)
    .set({
      recorded: 1,
      whiteRatingDelta: deltas.w,
      blackRatingDelta: deltas.b,
      updatedAt: new Date(),
    })
    .where(eq(schema.onlineMatches.id, row.id))
    .returning();
  return updated ?? row;
}

async function finishMatch(
  ctx: Ctx,
  row: MatchRow,
  winner: Color | "draw",
  reason: string,
  extra?: Partial<MatchRow>,
) {
  const db = ctx.db<typeof schema>();
  const [updated] = await db
    .update(schema.onlineMatches)
    .set({
      status: "finished",
      winner,
      endReason: reason,
      drawOfferBy: null,
      updatedAt: new Date(),
      ...extra,
    })
    .where(and(eq(schema.onlineMatches.id, row.id), ne(schema.onlineMatches.status, "finished")))
    .returning();
  if (!updated) {
    const rows = await db
      .select()
      .from(schema.onlineMatches)
      .where(eq(schema.onlineMatches.id, row.id));
    return rows[0] ?? row;
  }
  const recorded = await recordMatchForAccounts(ctx, updated);
  ctx.invalidateQueries();
  return recorded;
}

// ===== المطابقة التلقائية =====

type QueueRow = typeof schema.matchmakingQueue.$inferSelect;

const queueStateSchema = z.object({
  status: z.enum(["idle", "searching", "matched"]),
  timeMinutes: z.number().nullable(),
  rating: z.number().nullable(),
  waitedMs: z.number(),
  searchingCount: z.number(),
  window: z.number(),
  matchCode: z.string().nullable(),
  matchToken: z.string().nullable(),
  opponentUsername: z.string().nullable(),
  opponentRating: z.number().nullable(),
  yourColor: z.enum(["w", "b"]).nullable(),
});

type QueueState = z.infer<typeof queueStateSchema>;

const IDLE_QUEUE: QueueState = {
  status: "idle",
  timeMinutes: null,
  rating: null,
  waitedMs: 0,
  searchingCount: 0,
  window: ratingWindow(0),
  matchCode: null,
  matchToken: null,
  opponentUsername: null,
  opponentRating: null,
  yourColor: null,
};

async function cleanupQueue(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  // باحثون انقطعوا (أغلقوا الصفحة) يخرجون من الطابور
  await db
    .delete(schema.matchmakingQueue)
    .where(
      and(
        eq(schema.matchmakingQueue.status, "searching"),
        lt(schema.matchmakingQueue.lastSeenAt, now - QUEUE_FRESH_MS),
      ),
    );
  // صفوف مقترنة قديمة لا حاجة لها بعد انتهاء المباراة بفترة
  await db
    .delete(schema.matchmakingQueue)
    .where(
      and(
        eq(schema.matchmakingQueue.status, "matched"),
        lt(schema.matchmakingQueue.lastSeenAt, now - 2 * 60 * 60 * 1000),
      ),
    );
}

async function myQueueRow(ctx: Ctx, accountId: number): Promise<QueueRow | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.matchmakingQueue)
    .where(eq(schema.matchmakingQueue.accountId, accountId));
  return rows[0] ?? null;
}

async function queueStateFor(ctx: Ctx, account: AccountRow): Promise<QueueState> {
  const db = ctx.db<typeof schema>();
  const row = await myQueueRow(ctx, account.id);
  if (!row) return IDLE_QUEUE;
  const searching = await db
    .select()
    .from(schema.matchmakingQueue)
    .where(eq(schema.matchmakingQueue.status, "searching"));
  const freshCount = searching.filter((r) => Date.now() - r.lastSeenAt < QUEUE_FRESH_MS).length;
  const waitedMs = Math.max(0, Date.now() - row.enqueuedAt);
  if (row.status === "searching") {
    return {
      ...IDLE_QUEUE,
      status: "searching",
      timeMinutes: row.timeMinutes,
      rating: row.rating,
      waitedMs,
      searchingCount: freshCount,
      window: ratingWindow(waitedMs),
    };
  }
  // مقترن: اجلب المباراة لمعرفة الخصم ولوني
  let opponentUsername: string | null = null;
  let opponentRating: number | null = null;
  let yourColor: Color | null = null;
  if (row.matchCode) {
    const matches = await db
      .select()
      .from(schema.onlineMatches)
      .where(eq(schema.onlineMatches.code, row.matchCode));
    const match = matches[0];
    if (match) {
      yourColor = match.whiteAccountId === account.id ? "w" : "b";
      opponentUsername = yourColor === "w" ? match.blackUsername : match.whiteUsername;
      opponentRating = yourColor === "w" ? match.blackRatingBefore : match.whiteRatingBefore;
    }
  }
  return {
    ...IDLE_QUEUE,
    status: "matched",
    timeMinutes: row.timeMinutes,
    rating: row.rating,
    waitedMs,
    searchingCount: freshCount,
    window: ratingWindow(waitedMs),
    matchCode: row.matchCode,
    matchToken: row.matchToken,
    opponentUsername,
    opponentRating,
    yourColor,
  };
}

function newMatchCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from(
    { length: 8 },
    () => alphabet[Math.floor(Math.random() * alphabet.length)],
  ).join("");
}

/**
 * يحاول إقران اللاعب بباحث آخر: نفس الوقت، تقييم ضمن النافذة المتسعة،
 * والأقرب تقييماً أولاً. الادعاء بتحديثات مشروطة حتى لا يقترن لاعب بمباراتين.
 */
async function attemptPair(ctx: Ctx, account: AccountRow): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const mine = await myQueueRow(ctx, account.id);
  if (!mine || mine.status !== "searching") return false;
  const now = Date.now();
  const rows = await db
    .select()
    .from(schema.matchmakingQueue)
    .where(
      and(
        eq(schema.matchmakingQueue.status, "searching"),
        eq(schema.matchmakingQueue.timeMinutes, mine.timeMinutes),
        ne(schema.matchmakingQueue.accountId, account.id),
      ),
    );
  const candidates = rows
    .filter((r) => now - r.lastSeenAt < QUEUE_FRESH_MS)
    .filter((r) => {
      const window = Math.max(ratingWindow(now - mine.enqueuedAt), ratingWindow(now - r.enqueuedAt));
      return Math.abs(r.rating - mine.rating) <= window;
    })
    .sort(
      (a, b) =>
        Math.abs(a.rating - mine.rating) - Math.abs(b.rating - mine.rating) ||
        a.enqueuedAt - b.enqueuedAt,
    );
  const candidate = candidates[0];
  if (!candidate) return false;

  // ادعاء الخصم ثم ادعاء نفسي، وكلاهما مشروط بأنه ما زال يبحث
  const [claimedCandidate] = await db
    .update(schema.matchmakingQueue)
    .set({ status: "matched", matchedWithAccountId: account.id, lastSeenAt: now })
    .where(
      and(
        eq(schema.matchmakingQueue.id, candidate.id),
        eq(schema.matchmakingQueue.status, "searching"),
      ),
    )
    .returning();
  if (!claimedCandidate) return false;
  const [claimedMine] = await db
    .update(schema.matchmakingQueue)
    .set({ status: "matched", matchedWithAccountId: candidate.accountId, lastSeenAt: now })
    .where(
      and(eq(schema.matchmakingQueue.id, mine.id), eq(schema.matchmakingQueue.status, "searching")),
    )
    .returning();
  if (!claimedMine) {
    // سبقني لاعب ثالث إليّ: أعد الخصم للبحث
    await db
      .update(schema.matchmakingQueue)
      .set({ status: "searching", matchedWithAccountId: null })
      .where(
        and(
          eq(schema.matchmakingQueue.id, candidate.id),
          eq(schema.matchmakingQueue.matchedWithAccountId, account.id),
        ),
      );
    return false;
  }

  // الخادم ينشئ المباراة ويوزع الألوان عشوائياً ويبدأ الساعة
  const iAmWhite = Math.random() < 0.5;
  const myToken = crypto.randomUUID();
  const opponentToken = crypto.randomUUID();
  const ms = mine.timeMinutes * 60 * 1000;
  let match: MatchRow | undefined;
  for (let attempt = 0; attempt < 8 && !match; attempt++) {
    const code = newMatchCode();
    const existing = await db
      .select()
      .from(schema.onlineMatches)
      .where(eq(schema.onlineMatches.code, code));
    if (existing.length > 0) continue;
    const [created] = await db
      .insert(schema.onlineMatches)
      .values({
        code,
        fen: START_FEN,
        movesJson: "[]",
        whiteToken: iAmWhite ? myToken : opponentToken,
        blackToken: iAmWhite ? opponentToken : myToken,
        hostColor: iAmWhite ? "w" : "b",
        timeMinutes: mine.timeMinutes,
        whiteMs: ms,
        blackMs: ms,
        lastMoveAt: now,
        status: "active",
        expiresAt: null,
        whiteLastSeenAt: now,
        blackLastSeenAt: now,
        kind: "matchmaking",
        whiteAccountId: iAmWhite ? account.id : candidate.accountId,
        blackAccountId: iAmWhite ? candidate.accountId : account.id,
        whiteUsername: iAmWhite ? account.username : candidate.username,
        blackUsername: iAmWhite ? candidate.username : account.username,
        whiteRatingBefore: iAmWhite ? mine.rating : candidate.rating,
        blackRatingBefore: iAmWhite ? candidate.rating : mine.rating,
      })
      .returning();
    match = created;
  }
  if (!match) throw new Error("تعذر إنشاء مباراة المطابقة، حاول مرة ثانية.");
  await db.batch([
    db
      .update(schema.matchmakingQueue)
      .set({ matchCode: match.code, matchToken: myToken, lastSeenAt: now })
      .where(eq(schema.matchmakingQueue.id, mine.id)),
    db
      .update(schema.matchmakingQueue)
      .set({ matchCode: match.code, matchToken: opponentToken, lastSeenAt: now })
      .where(eq(schema.matchmakingQueue.id, candidate.id)),
  ]);
  ctx.invalidateQueries();
  return true;
}

/** مباراة مطابقة جارية لهذا الحساب إن وجدت (لمنع مباراتين متزامنتين واستعادة الجلسة). */
async function activeMatchmakingMatch(
  ctx: Ctx,
  accountId: number,
): Promise<{ match: MatchRow; token: string } | null> {
  const row = await myQueueRow(ctx, accountId);
  if (!row || row.status !== "matched" || !row.matchCode || !row.matchToken) return null;
  const db = ctx.db<typeof schema>();
  const matches = await db
    .select()
    .from(schema.onlineMatches)
    .where(eq(schema.onlineMatches.code, row.matchCode));
  const match = matches[0];
  if (!match || match.status === "finished" || match.status === "cancelled") return null;
  return { match, token: row.matchToken };
}

export const Actions = {
  getState: defineAction({
    description: "يجلب تقييمات اللاعب وسجل مبارياته والألغاز التي حلها، وبيانات حسابه إن سجل دخوله.",
    request: z.object({ sessionToken: z.string().max(200).optional() }),
    response: z.object({
      profile: profileSchema,
      account: accountSchema.nullable(),
      isOwner: z.boolean(),
      solvedPuzzleIds: z.array(z.string()),
      recentGames: z.array(
        z.object({
          id: z.number(),
          mode: z.enum(["computer", "online"]),
          result: z.enum(["win", "loss", "draw"]),
          detail: z.string(),
          movesCount: z.number(),
          moves: z.array(z.string()),
          pgn: z.string(),
          playerColor: z.enum(["w", "b"]).nullable(),
          timeMinutes: z.number().nullable(),
          ratingDelta: z.number(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const account = await authAccount(ctx, args.sessionToken);
      if (account) {
        const solved = await db
          .select()
          .from(schema.accountSolvedPuzzles)
          .where(eq(schema.accountSolvedPuzzles.accountId, account.id));
        const recent = await db
          .select()
          .from(schema.games)
          .where(eq(schema.games.accountId, account.id))
          .orderBy(desc(schema.games.id))
          .limit(20);
        return {
          profile: accountProfile(account),
          account: publicAccount(account),
          isOwner: ctx.viewer?.isOwner === true,
          solvedPuzzleIds: solved.map((s) => s.puzzleId),
          recentGames: recent.map((g) => ({
            id: g.id,
            mode: g.mode,
            result: g.result,
            detail: g.detail,
            movesCount: g.movesCount,
            moves: parseStoredMoves(g.movesJson),
            pgn: g.pgn,
            playerColor: g.playerColor,
            timeMinutes: g.timeMinutes,
            ratingDelta: g.ratingDelta,
            createdAt: g.createdAt.toISOString(),
          })),
        };
      }
      const profile = await ensureProfile(ctx);
      const solved = await db.select().from(schema.solvedPuzzles);
      // سجل صاحب المساحة القديم: مباريات بلا حساب مرتبط
      const allRecent = await db
        .select()
        .from(schema.games)
        .orderBy(desc(schema.games.id))
        .limit(60);
      const recent = allRecent.filter((g) => g.accountId === null).slice(0, 20);
      return {
        profile: publicProfile(profile),
        account: null,
        isOwner: ctx.viewer?.isOwner === true,
        solvedPuzzleIds: solved.map((s) => s.puzzleId),
        recentGames: recent.map((g) => ({
          id: g.id,
          mode: g.mode,
          result: g.result,
          detail: g.detail,
          movesCount: g.movesCount,
          moves: parseStoredMoves(g.movesJson),
          pgn: g.pgn,
          playerColor: g.playerColor,
          timeMinutes: g.timeMinutes,
          ratingDelta: g.ratingDelta,
          createdAt: g.createdAt.toISOString(),
        })),
      };
    },
  }),

  register: defineAction({
    description: "ينشئ حساب لاعب جديد باسم مستخدم وكلمة مرور مجزأة، ويبدأ تقييمه من ١٠٠.",
    request: z.object({
      username: z.string().trim().min(3).max(20),
      password: z.string().min(8).max(72),
    }),
    response: z.object({ sessionToken: z.string(), account: accountSchema }),
    async handler(ctx, args) {
      const problem = usernameProblem(args.username) ?? passwordProblem(args.password);
      if (problem) throw new Error(problem);
      const usernameLower = normalizeUsername(args.username);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.usernameLower, usernameLower));
      if (existing.length > 0) throw new Error("اسم المستخدم مأخوذ، اختر اسماً ثانياً.");
      const [account] = await db
        .insert(schema.accounts)
        .values({
          username: args.username.trim(),
          usernameLower,
          passwordHash: await hashPassword(args.password),
          rapid: ELO_START,
          blitz: ELO_START,
          bullet: ELO_START,
          lastSeenAt: Date.now(),
        })
        .returning();
      if (!account) throw new Error("تعذر إنشاء الحساب، حاول مرة ثانية.");
      const sessionToken = await createSession(ctx, account.id);
      ctx.invalidateQueries();
      return { sessionToken, account: publicAccount(account) };
    },
  }),

  login: defineAction({
    description: "يسجل دخول لاعب باسمه وكلمة مروره ويرجع توكن جلسة محفوظة.",
    request: z.object({
      username: z.string().trim().min(1).max(20),
      password: z.string().min(1).max(72),
    }),
    response: z.object({ sessionToken: z.string(), account: accountSchema }),
    async handler(ctx, args) {
      const usernameLower = normalizeUsername(args.username);
      if (loginBlocked(usernameLower)) {
        throw new Error("محاولات دخول كثيرة، انتظر ١٠ دقائق وحاول مرة ثانية.");
      }
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.usernameLower, usernameLower));
      const account = rows[0];
      // تحقق وهمي عند غياب الحساب حتى لا يكشف التوقيت وجود الاسم
      const stored =
        account?.passwordHash ??
        "pbkdf2$120000$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000";
      const ok = await verifyPassword(args.password, stored);
      if (!account || !ok) {
        noteFailedLogin(usernameLower);
        // تأخير تصاعدي مع تكرار الفشل
        const failures = failedLogins.get(usernameLower)?.length ?? 1;
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(2000, 150 * Math.pow(2, failures - 1))),
        );
        throw new Error("اسم المستخدم أو كلمة المرور غير صحيحة.");
      }
      failedLogins.delete(usernameLower);
      const sessionToken = await createSession(ctx, account.id);
      ctx.invalidateQueries();
      return { sessionToken, account: publicAccount(account) };
    },
  }),

  logout: defineAction({
    description: "يسجل خروج اللاعب ويلغي جلسة هذا الجهاز.",
    request: z.object({ sessionToken: z.string().min(1).max(200) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.sessions)
        .where(eq(schema.sessions.tokenHash, await hashToken(args.sessionToken)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  logoutAll: defineAction({
    description: "يلغي كل جلسات الحساب على كل الأجهزة.",
    request: z.object({ sessionToken: z.string().min(1).max(200) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const account = await requireAccount(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, account.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  changePassword: defineAction({
    description: "يغير كلمة مرور الحساب ويلغي كل الجلسات القديمة ويصدر جلسة جديدة لهذا الجهاز.",
    request: z.object({
      sessionToken: z.string().min(1).max(200),
      currentPassword: z.string().min(1).max(72),
      newPassword: z.string().min(8).max(72),
    }),
    response: z.object({ sessionToken: z.string() }),
    async handler(ctx, args) {
      const account = await requireAccount(ctx, args.sessionToken);
      if (!(await verifyPassword(args.currentPassword, account.passwordHash))) {
        throw new Error("كلمة المرور الحالية غير صحيحة.");
      }
      const problem = passwordProblem(args.newPassword);
      if (problem) throw new Error(problem);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.accounts)
        .set({ passwordHash: await hashPassword(args.newPassword) })
        .where(eq(schema.accounts.id, account.id));
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, account.id));
      const sessionToken = await createSession(ctx, account.id);
      ctx.invalidateQueries();
      return { sessionToken };
    },
  }),

  deleteAccount: defineAction({
    description: "يحذف حساب اللاعب وجلساته وسجله نهائياً بعد تأكيد كلمة المرور.",
    request: z.object({
      sessionToken: z.string().min(1).max(200),
      password: z.string().min(1).max(72),
      confirm: z.literal(true),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const account = await requireAccount(ctx, args.sessionToken);
      if (!(await verifyPassword(args.password, account.passwordHash))) {
        throw new Error("كلمة المرور غير صحيحة، لم يُحذف الحساب.");
      }
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.sessions).where(eq(schema.sessions.accountId, account.id)),
        db.delete(schema.matchmakingQueue).where(eq(schema.matchmakingQueue.accountId, account.id)),
        db
          .delete(schema.accountSolvedPuzzles)
          .where(eq(schema.accountSolvedPuzzles.accountId, account.id)),
        db.delete(schema.games).where(eq(schema.games.accountId, account.id)),
        db
          .update(schema.onlineMatches)
          .set({ whiteAccountId: null })
          .where(eq(schema.onlineMatches.whiteAccountId, account.id)),
        db
          .update(schema.onlineMatches)
          .set({ blackAccountId: null })
          .where(eq(schema.onlineMatches.blackAccountId, account.id)),
        db.delete(schema.accounts).where(eq(schema.accounts.id, account.id)),
      ]);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getPublicProfile: defineAction({
    description: "يعرض الملف العام للاعب: الاسم والتقييمات والسجل فقط.",
    request: z.object({ username: z.string().trim().min(1).max(20) }),
    response: z.object({
      account: z
        .object({
          username: z.string(),
          rapid: z.number(),
          blitz: z.number(),
          bullet: z.number(),
          puzzleRating: z.number(),
          wins: z.number(),
          losses: z.number(),
          draws: z.number(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.usernameLower, normalizeUsername(args.username)));
      const account = rows[0];
      if (!account) return { account: null };
      const { username, rapid, blitz, bullet, puzzleRating, wins, losses, draws } = account;
      return { account: { username, rapid, blitz, bullet, puzzleRating, wins, losses, draws } };
    },
  }),

  findMatch: defineAction({
    description: "يدخل اللاعب طابور المطابقة التلقائية للوقت المختار ويقرنه بخصم قريب التقييم.",
    request: z.object({
      sessionToken: z.string().min(1).max(200),
      timeMinutes: timeMinutesSchema,
    }),
    response: z.object({ queue: queueStateSchema }),
    async handler(ctx, args) {
      const account = await requireAccount(ctx, args.sessionToken);
      await cleanupQueue(ctx);
      const db = ctx.db<typeof schema>();
      const category = categoryFor(args.timeMinutes);
      const rating = account[category];
      let existing = await myQueueRow(ctx, account.id);
      if (existing?.status === "matched") {
        const active = await activeMatchmakingMatch(ctx, account.id);
        if (active) return { queue: await queueStateFor(ctx, account) };
        await db
          .delete(schema.matchmakingQueue)
          .where(eq(schema.matchmakingQueue.id, existing.id));
        existing = null;
      }
      if (existing) {
        // تحديث الوقت/التقييم إن غيرهما وهو يبحث
        await db
          .update(schema.matchmakingQueue)
          .set({
            timeMinutes: args.timeMinutes,
            rating,
            username: account.username,
            lastSeenAt: Date.now(),
            enqueuedAt:
              existing.timeMinutes === args.timeMinutes ? existing.enqueuedAt : Date.now(),
          })
          .where(eq(schema.matchmakingQueue.id, existing.id));
      } else {
        await db.insert(schema.matchmakingQueue).values({
          accountId: account.id,
          username: account.username,
          timeMinutes: args.timeMinutes,
          rating,
          status: "searching",
          enqueuedAt: Date.now(),
          lastSeenAt: Date.now(),
        });
      }
      await attemptPair(ctx, account);
      ctx.invalidateQueries();
      return { queue: await queueStateFor(ctx, account) };
    },
  }),

  queueStatus: defineAction({
    description: "يجلب حالة بحث اللاعب عن خصم، ويعيد محاولة الإقران مع اتساع نافذة التقييم.",
    request: z.object({ sessionToken: z.string().min(1).max(200) }),
    response: z.object({ queue: queueStateSchema }),
    async handler(ctx, args) {
      const account = await requireAccount(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const mine = await myQueueRow(ctx, account.id);
      if (mine) {
        await db
          .update(schema.matchmakingQueue)
          .set({ lastSeenAt: Date.now() })
          .where(eq(schema.matchmakingQueue.id, mine.id));
      }
      await cleanupQueue(ctx);
      if (mine?.status === "matched") {
        const active = await activeMatchmakingMatch(ctx, account.id);
        if (!active) {
          await db
            .delete(schema.matchmakingQueue)
            .where(eq(schema.matchmakingQueue.id, mine.id));
          return { queue: IDLE_QUEUE };
        }
      }
      if (mine?.status === "searching") await attemptPair(ctx, account);
      return { queue: await queueStateFor(ctx, account) };
    },
  }),

  cancelSearch: defineAction({
    description: "يلغي بحث اللاعب عن خصم ويخرجه من طابور المطابقة.",
    request: z.object({ sessionToken: z.string().min(1).max(200) }),
    response: z.object({ queue: queueStateSchema }),
    async handler(ctx, args) {
      const account = await requireAccount(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const mine = await myQueueRow(ctx, account.id);
      if (mine?.status === "searching") {
        await db.delete(schema.matchmakingQueue).where(eq(schema.matchmakingQueue.id, mine.id));
        ctx.invalidateQueries();
        return { queue: IDLE_QUEUE };
      }
      return { queue: await queueStateFor(ctx, account) };
    },
  }),

  recordComputerGame: defineAction({
    description: "يسجل نتيجة مباراة ضد الكمبيوتر ويحدث تقييم اللاعب حسب الوقت والصعوبة.",
    request: z.object({
      result: z.enum(["win", "loss", "draw"]),
      difficulty: z.enum(["easy", "medium", "hard"]),
      timeMinutes: timeMinutesSchema,
      moves: z.array(uciSchema).min(1).max(600),
      playerColor: z.enum(["w", "b"]),
      detail: z.string().min(1).max(120),
      sessionToken: z.string().max(200).optional(),
    }),
    response: z.object({
      recorded: z.boolean(),
      ratingDelta: z.number(),
      profile: profileSchema,
    }),
    async handler(ctx, args) {
      const sans = replaySans(args.moves);
      if (!sans) throw new Error("نقلات المباراة غير قانونية، لم تُسجل.");
      const category = categoryFor(args.timeMinutes);
      const opponent = COMPUTER_RATING[args.difficulty];
      const score = args.result === "win" ? 1 : args.result === "draw" ? 0.5 : 0;
      const db = ctx.db<typeof schema>();
      const account = await authAccount(ctx, args.sessionToken);
      let recorded = false;
      let ratingDelta = 0;
      let resultProfile: z.infer<typeof profileSchema> | null = null;

      if (account) {
        const ratedGames = account.wins + account.losses + account.draws;
        const { next, delta } = eloNext(account[category], opponent, score, ratedGames);
        const [updated] = await db
          .update(schema.accounts)
          .set({
            [category]: next,
            wins: account.wins + (args.result === "win" ? 1 : 0),
            losses: account.losses + (args.result === "loss" ? 1 : 0),
            draws: account.draws + (args.result === "draw" ? 1 : 0),
          })
          .where(eq(schema.accounts.id, account.id))
          .returning();
        await db.insert(schema.games).values({
          accountId: account.id,
          mode: "computer",
          result: args.result,
          detail: args.detail,
          movesCount: args.moves.length,
          movesJson: JSON.stringify(args.moves),
          pgn: pgnFor(sans),
          playerColor: args.playerColor,
          timeMinutes: args.timeMinutes,
          ratingDelta: delta,
        });
        recorded = true;
        ratingDelta = delta;
        resultProfile = accountProfile(updated ?? account);
      }

      if (ctx.viewer?.isOwner === true) {
        const profile = await ensureProfile(ctx);
        const current = profile[category];
        const expected = 1 / (1 + Math.pow(10, (opponent - current) / 400));
        const delta = Math.round(32 * (score - expected));
        const next = Math.max(50, current + delta);
        const [updated] = await db
          .update(schema.profile)
          .set({
            [category]: next,
            wins: profile.wins + (args.result === "win" ? 1 : 0),
            losses: profile.losses + (args.result === "loss" ? 1 : 0),
            draws: profile.draws + (args.result === "draw" ? 1 : 0),
            updatedAt: new Date(),
          })
          .where(eq(schema.profile.id, 1))
          .returning();
        await db.insert(schema.games).values({
          mode: "computer",
          result: args.result,
          detail: args.detail,
          movesCount: args.moves.length,
          movesJson: JSON.stringify(args.moves),
          pgn: pgnFor(sans),
          playerColor: args.playerColor,
          timeMinutes: args.timeMinutes,
          ratingDelta: next - current,
        });
        recorded = true;
        if (!account) {
          ratingDelta = next - current;
          resultProfile = publicProfile(updated ?? profile);
        }
      }

      if (!resultProfile) {
        resultProfile = publicProfile(await ensureProfile(ctx));
      }
      if (recorded) ctx.invalidateQueries();
      return { recorded, ratingDelta, profile: resultProfile };
    },
  }),

  recordPuzzleSolved: defineAction({
    description: "يسجل حل لغز لأول مرة ويرفع تقييم الألغاز.",
    request: z.object({ puzzleId: z.string().min(1).max(60), solutionMoves: z.array(uciSchema).min(1).max(10), sessionToken: z.string().max(200).optional() }),
    response: z.object({
      firstTime: z.boolean(),
      profile: profileSchema,
      solvedPuzzleIds: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const puzzle = PUZZLES.find((p) => p.id === args.puzzleId);
      if (!puzzle) throw new Error("لغز غير معروف.");
      // التحقق خلفياً: الحل يجب أن ينتهي بكش مات للمهاجم ضمن عدد النقلات
      const attacker = parseFen(puzzle.fen).turn;
      let state = parseFen(puzzle.fen);
      let attackerMoves = 0;
      for (const uci of args.solutionMoves) {
        const move = findLegalMove(state, uci);
        if (!move) throw new Error("حل اللغز غير قانوني، لم يُسجل.");
        if (state.turn === attacker) attackerMoves += 1;
        state = applyMove(state, move);
      }
      const status = gameStatus(state);
      if (status.kind !== "checkmate" || status.winner !== attacker || attackerMoves > puzzle.mateIn) {
        throw new Error("هذا الحل لا ينهي اللغز بكش مات، لم يُسجل.");
      }
      const db = ctx.db<typeof schema>();
      const account = await authAccount(ctx, args.sessionToken);
      let firstTime = false;
      if (account) {
        const existing = await db
          .select()
          .from(schema.accountSolvedPuzzles)
          .where(
            and(
              eq(schema.accountSolvedPuzzles.accountId, account.id),
              eq(schema.accountSolvedPuzzles.puzzleId, args.puzzleId),
            ),
          );
        let current = account;
        if (existing.length === 0) {
          firstTime = true;
          await db
            .insert(schema.accountSolvedPuzzles)
            .values({ accountId: account.id, puzzleId: args.puzzleId });
          const [updated] = await db
            .update(schema.accounts)
            .set({ puzzleRating: account.puzzleRating + 8 })
            .where(eq(schema.accounts.id, account.id))
            .returning();
          current = updated ?? account;
          ctx.invalidateQueries();
        }
        const solved = await db
          .select()
          .from(schema.accountSolvedPuzzles)
          .where(eq(schema.accountSolvedPuzzles.accountId, account.id));
        return {
          firstTime,
          profile: accountProfile(current),
          solvedPuzzleIds: solved.map((s) => s.puzzleId),
        };
      }
      const profile = await ensureProfile(ctx);
      const existing = await db
        .select()
        .from(schema.solvedPuzzles)
        .where(eq(schema.solvedPuzzles.puzzleId, args.puzzleId));
      let current = profile;
      if (existing.length === 0 && ctx.viewer?.isOwner === true) {
        firstTime = true;
        await db.insert(schema.solvedPuzzles).values({ puzzleId: args.puzzleId });
        const [updated] = await db
          .update(schema.profile)
          .set({ puzzleRating: profile.puzzleRating + 8, updatedAt: new Date() })
          .where(eq(schema.profile.id, 1))
          .returning();
        current = updated ?? profile;
        ctx.invalidateQueries();
      }
      const solved = await db.select().from(schema.solvedPuzzles);
      return {
        firstTime,
        profile: publicProfile(current),
        solvedPuzzleIds: solved.map((s) => s.puzzleId),
      };
    },
  }),

  resetStats: defineAction({
    description: "يصفر سجل المباريات والألغاز ويعيد التقييمات لنقطة البداية بعد تأكيد صريح.",
    request: z.object({ confirm: z.literal(true) }),
    response: z.object({ profile: profileSchema }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("هذا الإجراء لصاحب المساحة فقط.");
      const db = ctx.db<typeof schema>();
      await ensureProfile(ctx);
      await db.batch([
        db.delete(schema.games).where(isNull(schema.games.accountId)),
        db.delete(schema.solvedPuzzles),
        db
          .update(schema.profile)
          .set({ ...INITIAL, wins: 0, losses: 0, draws: 0, updatedAt: new Date() })
          .where(eq(schema.profile.id, 1)),
      ]);
      ctx.invalidateQueries();
      const profile = await ensureProfile(ctx);
      return { profile: publicProfile(profile) };
    },
  }),

  resetAccountStats: defineAction({
    description: "يصفر تقييمات حساب اللاعب وسجله وألغازة ويعيد Elo لنقطة البداية ١٠٠ بعد تأكيد صريح.",
    request: z.object({
      sessionToken: z.string().min(1).max(200),
      confirm: z.literal(true),
    }),
    response: z.object({ account: accountSchema }),
    async handler(ctx, args) {
      const account = await requireAccount(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.delete(schema.games).where(eq(schema.games.accountId, account.id)),
        db
          .delete(schema.accountSolvedPuzzles)
          .where(eq(schema.accountSolvedPuzzles.accountId, account.id)),
        db.delete(schema.matchmakingQueue).where(eq(schema.matchmakingQueue.accountId, account.id)),
        db
          .update(schema.accounts)
          .set({
            rapid: ELO_START,
            blitz: ELO_START,
            bullet: ELO_START,
            puzzleRating: 1005,
            wins: 0,
            losses: 0,
            draws: 0,
          })
          .where(eq(schema.accounts.id, account.id)),
      ]);
      ctx.invalidateQueries();
      const rows = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, account.id));
      return { account: publicAccount(rows[0] ?? account) };
    },
  }),

  createOnlineMatch: defineAction({
    description: "ينشئ مباراة أونلاين ضد صديق ويرجع رمز المشاركة وتوكن اللاعب.",
    request: z.object({
      timeMinutes: timeMinutesSchema,
      color: z.enum(["w", "b", "random"]),
      sessionToken: z.string().max(200).optional(),
    }),
    response: z.object({ match: matchSchema, token: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const account = await authAccount(ctx, args.sessionToken);
      const hostColor: Color =
        args.color === "random" ? (Math.random() < 0.5 ? "w" : "b") : args.color;
      const token = crypto.randomUUID();
      const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      let row: MatchRow | undefined;
      for (let attempt = 0; attempt < 8 && !row; attempt++) {
        const code = Array.from(
          { length: 8 },
          () => alphabet[Math.floor(Math.random() * alphabet.length)],
        ).join("");
        const existing = await db
          .select()
          .from(schema.onlineMatches)
          .where(eq(schema.onlineMatches.code, code));
        if (existing.length > 0) continue;
        const ms = args.timeMinutes * 60 * 1000;
        const [created] = await db
          .insert(schema.onlineMatches)
          .values({
            code,
            fen: START_FEN,
            movesJson: "[]",
            whiteToken: hostColor === "w" ? token : null,
            blackToken: hostColor === "b" ? token : null,
            hostColor,
            timeMinutes: args.timeMinutes,
            whiteMs: ms,
            blackMs: ms,
            lastMoveAt: Date.now(),
            status: "waiting",
            expiresAt: Date.now() + WAITING_TTL_MS,
            whiteLastSeenAt: hostColor === "w" ? Date.now() : null,
            blackLastSeenAt: hostColor === "b" ? Date.now() : null,
            kind: "friend",
            whiteAccountId: hostColor === "w" ? (account?.id ?? null) : null,
            blackAccountId: hostColor === "b" ? (account?.id ?? null) : null,
            whiteUsername: hostColor === "w" ? (account?.username ?? null) : null,
            blackUsername: hostColor === "b" ? (account?.username ?? null) : null,
            whiteRatingBefore:
              hostColor === "w" && account ? account[categoryFor(args.timeMinutes)] : null,
            blackRatingBefore:
              hostColor === "b" && account ? account[categoryFor(args.timeMinutes)] : null,
          })
          .returning();
        row = created;
      }
      if (!row) throw new Error("تعذر إنشاء المباراة، حاول مرة ثانية.");
      ctx.invalidateQueries();
      return { match: publicMatch(row, token), token };
    },
  }),

  joinOnlineMatch: defineAction({
    description: "ينضم لمباراة أونلاين بالرمز ويأخذ اللون الشاغر.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      sessionToken: z.string().max(200).optional(),
    }),
    response: z.object({ match: matchSchema, token: z.string() }),
    async handler(ctx, args) {
      const account = await authAccount(ctx, args.sessionToken);
      let row: MatchRow;
      try {
        row = await loadMatch(ctx, args.code);
      } catch (e) {
        if (noteFailedJoin()) throw new Error("محاولات انضمام كثيرة، انتظر قليلاً وحاول مرة ثانية.");
        throw e;
      }
      if (row.status === "cancelled") throw new Error("انتهت صلاحية هذه الدعوة أو أُلغيت. اطلب رمزاً جديداً.");
      if (row.status === "finished") throw new Error("هذه المباراة انتهت. اطلب رمزاً جديداً.");
      if (row.whiteToken && row.blackToken) throw new Error("المباراة ممتلئة، فيها لاعبان.");
      if (
        account &&
        (row.whiteAccountId === account.id || row.blackAccountId === account.id)
      ) {
        throw new Error("هذه مباراتك أنت، ما تقدر تلعب ضد نفسك.");
      }
      const token = crypto.randomUUID();
      const db = ctx.db<typeof schema>();
      const [updated] = await db
        .update(schema.onlineMatches)
        .set({
          whiteToken: row.whiteToken ?? token,
          blackToken: row.whiteToken ? token : row.blackToken,
          status: "active",
          expiresAt: null,
          whiteLastSeenAt: row.whiteToken ? row.whiteLastSeenAt : Date.now(),
          blackLastSeenAt: row.whiteToken ? Date.now() : row.blackLastSeenAt,
          whiteAccountId: row.whiteToken ? row.whiteAccountId : (account?.id ?? null),
          blackAccountId: row.whiteToken ? (account?.id ?? null) : row.blackAccountId,
          whiteUsername: row.whiteToken ? row.whiteUsername : (account?.username ?? null),
          blackUsername: row.whiteToken ? (account?.username ?? null) : row.blackUsername,
          whiteRatingBefore: row.whiteToken
            ? row.whiteRatingBefore
            : account
              ? account[categoryFor(row.timeMinutes)]
              : null,
          blackRatingBefore: row.whiteToken
            ? account
              ? account[categoryFor(row.timeMinutes)]
              : null
            : row.blackRatingBefore,
          lastMoveAt: Date.now(),
          updatedAt: new Date(),
        })
        .where(eq(schema.onlineMatches.id, row.id))
        .returning();
      ctx.invalidateQueries();
      const finalRow = updated ?? row;
      return { match: publicMatch(finalRow, token), token };
    },
  }),

  getOnlineMatch: defineAction({
    description: "يجلب حالة مباراة أونلاين بالرمز، مع لون اللاعب إذا أرسل توكنه.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().max(80).optional(),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      let row = await loadMatch(ctx, args.code);
      if (args.token && (row.whiteToken === args.token || row.blackToken === args.token)) {
        const isWhite = row.whiteToken === args.token;
        const lastSeen = isWhite ? row.whiteLastSeenAt : row.blackLastSeenAt;
        if (!lastSeen || Date.now() - lastSeen > 8000) {
          const db = ctx.db<typeof schema>();
          const [updated] = await db
            .update(schema.onlineMatches)
            .set(isWhite ? { whiteLastSeenAt: Date.now() } : { blackLastSeenAt: Date.now() })
            .where(eq(schema.onlineMatches.id, row.id))
            .returning();
          if (updated) row = updated;
        }
      }
      return { match: publicMatch(row, args.token) };
    },
  }),

  onlineCancel: defineAction({
    description: "يلغي مباراة أونلاين قبل النقلة الأولى دون تسجيل نتيجة.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      colorForToken(row, args.token);
      if (row.status === "cancelled" || row.status === "finished") {
        return { match: publicMatch(row, args.token) };
      }
      if (row.kind === "matchmaking") {
        throw new Error("مباراة المطابقة المصنفة ما تُلغى، يمكنك الاستسلام.");
      }
      if (parseMoves(row).length > 0) {
        throw new Error("بدأت المباراة، الإلغاء متاح قبل النقلة الأولى فقط. يمكنك الاستسلام.");
      }
      const db = ctx.db<typeof schema>();
      const [updated] = await db
        .update(schema.onlineMatches)
        .set({ status: "cancelled", endReason: "أُلغيت قبل البداية", drawOfferBy: null, updatedAt: new Date() })
        .where(eq(schema.onlineMatches.id, row.id))
        .returning();
      ctx.invalidateQueries();
      return { match: publicMatch(updated ?? row, args.token) };
    },
  }),

  onlineMove: defineAction({
    description: "ينفذ نقلة في مباراة أونلاين بعد التحقق من قانونيتها والوقت.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
      uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/),
      expectedMoveSeq: z.number().int().min(0).max(1000).optional(),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      const color = colorForToken(row, args.token);
      if (row.status !== "active") throw new Error("المباراة ليست جارية الآن.");
      // منع التنفيذ المكرر: إن تقدمت المباراة عن ما يعرفه العميل، أعد الحالة الحالية دون تطبيق
      if (args.expectedMoveSeq !== undefined && args.expectedMoveSeq !== parseMoves(row).length) {
        return { match: publicMatch(row, args.token) };
      }
      const state = parseFen(row.fen);
      if (state.turn !== color) throw new Error("مو دورك الآن، انتظر نقلة خصمك.");
      const now = Date.now();
      const elapsed = Math.max(0, now - row.lastMoveAt);
      const remaining = (color === "w" ? row.whiteMs : row.blackMs) - elapsed;
      if (remaining <= 0) {
        const winner: Color | "draw" = canMate(state, color === "w" ? "b" : "w")
          ? color === "w"
            ? "b"
            : "w"
          : "draw";
        const finished = await finishMatch(ctx, row, winner, "انتهى الوقت", {
          whiteMs: color === "w" ? 0 : row.whiteMs,
          blackMs: color === "b" ? 0 : row.blackMs,
        });
        return { match: publicMatch(finished, args.token) };
      }
      const move = findLegalMove(state, args.uci);
      if (!move) throw new Error("هذه النقلة غير قانونية.");
      const next = applyMove(state, move);
      const moves = [...parseMoves(row), args.uci];
      const status = gameStatus(next);
      // تكرار الوضعية ثلاث مرات
      let replay = parseFen(START_FEN);
      const counts = new Map<string, number>();
      counts.set(positionKey(replay), 1);
      for (const u of moves) {
        const m = findLegalMove(replay, u);
        if (!m) break;
        replay = applyMove(replay, m);
        const key = positionKey(replay);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const repeated = (counts.get(positionKey(next)) ?? 0) >= 3;
      const db = ctx.db<typeof schema>();
      const base = {
        fen: toFen(next),
        movesJson: JSON.stringify(moves),
        whiteMs: color === "w" ? remaining : row.whiteMs,
        blackMs: color === "b" ? remaining : row.blackMs,
        lastMoveAt: now,
        drawOfferBy: null,
        updatedAt: new Date(),
      };
      let finalRow: MatchRow;
      if (status.kind === "checkmate") {
        finalRow = await finishMatch(ctx, row, status.winner, "كش مات", base);
      } else if (status.kind === "stalemate") {
        finalRow = await finishMatch(ctx, row, "draw", "جمود، لا نقلات قانونية", base);
      } else if (status.kind === "draw") {
        finalRow = await finishMatch(
          ctx,
          row,
          "draw",
          status.reason === "material" ? "قطع غير كافية للمات" : "خمسون نقلة بدون أخذ أو بيدق",
          base,
        );
      } else if (repeated) {
        finalRow = await finishMatch(ctx, row, "draw", "تكرار الوضعية ثلاث مرات", base);
      } else {
        const [updated] = await db
          .update(schema.onlineMatches)
          .set(base)
          .where(eq(schema.onlineMatches.id, row.id))
          .returning();
        finalRow = updated ?? row;
        ctx.invalidateQueries();
      }
      return { match: publicMatch(finalRow, args.token) };
    },
  }),

  onlineResign: defineAction({
    description: "يستسلم لاعب في مباراة أونلاين فتنتهي لصالح خصمه.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      const color = colorForToken(row, args.token);
      if (row.status === "finished") return { match: publicMatch(row, args.token) };
      const finished = await finishMatch(ctx, row, color === "w" ? "b" : "w", "استسلام");
      return { match: publicMatch(finished, args.token) };
    },
  }),

  onlineDraw: defineAction({
    description: "يعرض التعادل أو يقبله أو يرفضه في مباراة أونلاين.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
      action: z.enum(["offer", "accept", "decline"]),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      const color = colorForToken(row, args.token);
      if (row.status !== "active") throw new Error("المباراة ليست جارية الآن.");
      const db = ctx.db<typeof schema>();
      if (args.action === "accept") {
        if (!row.drawOfferBy || row.drawOfferBy === color) {
          throw new Error("لا يوجد عرض تعادل من خصمك.");
        }
        const finished = await finishMatch(ctx, row, "draw", "اتفاق على التعادل");
        return { match: publicMatch(finished, args.token) };
      }
      const [updated] = await db
        .update(schema.onlineMatches)
        .set({
          drawOfferBy: args.action === "offer" ? color : null,
          updatedAt: new Date(),
        })
        .where(eq(schema.onlineMatches.id, row.id))
        .returning();
      ctx.invalidateQueries();
      return { match: publicMatch(updated ?? row, args.token) };
    },
  }),

  onlineClaimTimeout: defineAction({
    description: "يطالب بالفوز لانتهاء وقت الخصم في مباراة أونلاين.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      const color = colorForToken(row, args.token);
      if (row.status !== "active") return { match: publicMatch(row, args.token) };
      const state = parseFen(row.fen);
      if (state.turn === color) throw new Error("الدور عليك، وقت خصمك لا يمشي الآن.");
      const elapsed = Math.max(0, Date.now() - row.lastMoveAt);
      const opponentRemaining = (state.turn === "w" ? row.whiteMs : row.blackMs) - elapsed;
      if (opponentRemaining > 0) throw new Error("وقت خصمك لم ينته بعد.");
      const winner: Color | "draw" = canMate(state, color) ? color : "draw";
      const finished = await finishMatch(ctx, row, winner, "انتهى الوقت", {
        whiteMs: state.turn === "w" ? 0 : row.whiteMs,
        blackMs: state.turn === "b" ? 0 : row.blackMs,
      });
      return { match: publicMatch(finished, args.token) };
    },
  }),

  onlineClaimAbsence: defineAction({
    description: "يطالب بالفوز لغياب الخصم عن مباراة أونلاين جارية أكثر من دقيقتين.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      const color = colorForToken(row, args.token);
      if (row.status !== "active") return { match: publicMatch(row, args.token) };
      if (parseMoves(row).length < 2) {
        throw new Error("حسم الغياب متاح بعد بدء اللعب فعلياً، وقبلها يمكنك الإلغاء.");
      }
      const opponentSeen = color === "w" ? row.blackLastSeenAt : row.whiteLastSeenAt;
      if (!opponentSeen || Date.now() - opponentSeen < ABSENCE_CLAIM_MS) {
        throw new Error("خصمك ما غاب دقيقتين بعد.");
      }
      const finished = await finishMatch(ctx, row, color, "غياب الخصم");
      return { match: publicMatch(finished, args.token) };
    },
  }),

  onlineRematch: defineAction({
    description: "يبدأ مباراة جديدة بنفس الرمز مع تبديل الألوان بعد انتهاء المباراة.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
    }),
    response: z.object({ match: matchSchema }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      colorForToken(row, args.token);
      if (row.status !== "finished" || !row.whiteToken || !row.blackToken) {
        throw new Error("إعادة المباراة متاحة بعد انتهائها وبوجود لاعبين.");
      }
      const ms = row.timeMinutes * 60 * 1000;
      const db = ctx.db<typeof schema>();
      // تقييما الحسابين الحاليان أساس حساب Elo للمباراة الجديدة
      const category = categoryFor(row.timeMinutes);
      const ratingOf = async (accountId: number | null): Promise<number | null> => {
        if (!accountId) return null;
        const rows = await db
          .select()
          .from(schema.accounts)
          .where(eq(schema.accounts.id, accountId));
        return rows[0] ? rows[0][category] : null;
      };
      const newWhiteRating = await ratingOf(row.blackAccountId);
      const newBlackRating = await ratingOf(row.whiteAccountId);
      const [updated] = await db
        .update(schema.onlineMatches)
        .set({
          fen: START_FEN,
          movesJson: "[]",
          whiteToken: row.blackToken,
          blackToken: row.whiteToken,
          whiteAccountId: row.blackAccountId,
          blackAccountId: row.whiteAccountId,
          whiteUsername: row.blackUsername,
          blackUsername: row.whiteUsername,
          whiteRatingBefore: newWhiteRating,
          blackRatingBefore: newBlackRating,
          whiteRatingDelta: null,
          blackRatingDelta: null,
          recorded: 0,
          hostColor: row.hostColor === "w" ? "b" : "w",
          whiteMs: ms,
          blackMs: ms,
          lastMoveAt: Date.now(),
          status: "active",
          winner: null,
          endReason: null,
          drawOfferBy: null,
          recordedForOwner: 0,
          updatedAt: new Date(),
        })
        .where(eq(schema.onlineMatches.id, row.id))
        .returning();
      ctx.invalidateQueries();
      return { match: publicMatch(updated ?? row, args.token) };
    },
  }),

  recordOnlineResult: defineAction({
    description: "يسجل نتيجة مباراة أونلاين منتهية في سجل صاحب المساحة مرة واحدة.",
    request: z.object({
      code: z.string().trim().min(4).max(12),
      token: z.string().min(1).max(80),
    }),
    response: z.object({ recorded: z.boolean() }),
    async handler(ctx, args) {
      const row = await loadMatch(ctx, args.code);
      const color = colorForToken(row, args.token);
      if (
        ctx.viewer?.isOwner !== true ||
        row.status !== "finished" ||
        row.recordedForOwner === 1 ||
        !row.winner
      ) {
        return { recorded: false };
      }
      const result = row.winner === "draw" ? "draw" : row.winner === color ? "win" : "loss";
      const onlineMoves = parseMoves(row);
      const onlineSans = replaySans(onlineMoves) ?? [];
      const profile = await ensureProfile(ctx);
      const db = ctx.db<typeof schema>();
      await db.batch([
        db.insert(schema.games).values({
          mode: "online",
          result,
          detail: `ضد صديق · ${row.timeMinutes} دقائق · ${row.endReason ?? ""}`.trim(),
          movesCount: onlineMoves.length,
          movesJson: JSON.stringify(onlineMoves),
          pgn: pgnFor(onlineSans),
          playerColor: color,
          timeMinutes: row.timeMinutes,
          ratingDelta: 0,
        }),
        db
          .update(schema.profile)
          .set({
            wins: profile.wins + (result === "win" ? 1 : 0),
            losses: profile.losses + (result === "loss" ? 1 : 0),
            draws: profile.draws + (result === "draw" ? 1 : 0),
            updatedAt: new Date(),
          })
          .where(eq(schema.profile.id, 1)),
        db
          .update(schema.onlineMatches)
          .set({ recordedForOwner: 1 })
          .where(eq(schema.onlineMatches.id, row.id)),
      ]);
      ctx.invalidateQueries();
      return { recorded: true };
    },
  }),
} satisfies ActionsModule;

