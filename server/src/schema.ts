import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

// ملف اللاعب: التقييمات والسجل. صف واحد فقط (id = 1).
export const profile = sqliteTable("profile", {
  id: integer("id").primaryKey(),
  rapid: integer("rapid").notNull(),
  blitz: integer("blitz").notNull(),
  bullet: integer("bullet").notNull(),
  puzzleRating: integer("puzzle_rating").notNull(),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  draws: integer("draws").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const solvedPuzzles = sqliteTable("solved_puzzles", {
  puzzleId: text("puzzle_id").primaryKey(),
  solvedAt: integer("solved_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// حسابات اللاعبين: اسم مستخدم وكلمة مرور مجزأة (PBKDF2) وتقييمات وسجل خاص بكل حساب.
export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull(),
  usernameLower: text("username_lower").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  rapid: integer("rapid").notNull().default(100),
  blitz: integer("blitz").notNull().default(100),
  bullet: integer("bullet").notNull().default(100),
  puzzleRating: integer("puzzle_rating").notNull().default(1005),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  draws: integer("draws").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lastSeenAt: integer("last_seen_at"),
});

// جلسات تسجيل الدخول: يُحفظ تجزئة التوكن فقط، والتوكن نفسه عند اللاعب.
export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  expiresAt: integer("expires_at").notNull(),
});

// قائمة انتظار المطابقة التلقائية: صف لكل لاعب يبحث، ويتحول لمقترن عند إيجاد خصم.
export const matchmakingQueue = sqliteTable("matchmaking_queue", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull().unique(),
  username: text("username").notNull(),
  timeMinutes: integer("time_minutes").notNull(),
  rating: integer("rating").notNull(),
  status: text("status", { enum: ["searching", "matched"] }).notNull().default("searching"),
  matchCode: text("match_code"),
  matchToken: text("match_token"),
  matchedWithAccountId: integer("matched_with_account_id"),
  enqueuedAt: integer("enqueued_at").notNull(),
  lastSeenAt: integer("last_seen_at").notNull(),
});

// ألغاز حلها صاحب حساب (منفصلة عن سجل الملف المشترك الذي يراه الضيوف).
export const accountSolvedPuzzles = sqliteTable("account_solved_puzzles", {
  accountId: integer("account_id").notNull(),
  puzzleId: text("puzzle_id").notNull(),
  solvedAt: integer("solved_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// سجل المباريات المنتهية (ضد الكمبيوتر أو صديق أو مطابقة أونلاين).
export const games = sqliteTable("games", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id"),
  mode: text("mode", { enum: ["computer", "online"] }).notNull(),
  result: text("result", { enum: ["win", "loss", "draw"] }).notNull(),
  detail: text("detail").notNull(),
  movesCount: integer("moves_count").notNull(),
  movesJson: text("moves_json").notNull().default("[]"),
  pgn: text("pgn").notNull().default(""),
  playerColor: text("player_color", { enum: ["w", "b"] }),
  timeMinutes: integer("time_minutes"),
  ratingDelta: integer("rating_delta").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// مباراة أونلاين ضد صديق برمز. الرمز للمشاركة، والتوكن يثبت هوية كل لاعب.
export const onlineMatches = sqliteTable("online_matches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull().unique(),
  fen: text("fen").notNull(),
  movesJson: text("moves_json").notNull().default("[]"),
  whiteToken: text("white_token"),
  blackToken: text("black_token"),
  hostColor: text("host_color", { enum: ["w", "b"] }).notNull(),
  timeMinutes: integer("time_minutes").notNull(),
  whiteMs: integer("white_ms").notNull(),
  blackMs: integer("black_ms").notNull(),
  lastMoveAt: integer("last_move_at").notNull(),
  status: text("status", { enum: ["waiting", "active", "finished", "cancelled"] }).notNull(),
  expiresAt: integer("expires_at"),
  whiteLastSeenAt: integer("white_last_seen_at"),
  blackLastSeenAt: integer("black_last_seen_at"),
  winner: text("winner", { enum: ["w", "b", "draw"] }),
  endReason: text("end_reason"),
  drawOfferBy: text("draw_offer_by", { enum: ["w", "b"] }),
  recordedForOwner: integer("recorded_for_owner").notNull().default(0),
  // مباريات المطابقة التلقائية: حسابا اللاعبين وتقييماهما قبل المباراة وبعدها.
  kind: text("kind", { enum: ["friend", "matchmaking"] }).notNull().default("friend"),
  whiteAccountId: integer("white_account_id"),
  blackAccountId: integer("black_account_id"),
  whiteUsername: text("white_username"),
  blackUsername: text("black_username"),
  whiteRatingBefore: integer("white_rating_before"),
  blackRatingBefore: integer("black_rating_before"),
  whiteRatingDelta: integer("white_rating_delta"),
  blackRatingDelta: integer("black_rating_delta"),
  recorded: integer("recorded").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
