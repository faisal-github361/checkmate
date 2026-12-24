DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE profile (
  id INTEGER PRIMARY KEY,
  rapid INTEGER NOT NULL,
  blitz INTEGER NOT NULL,
  bullet INTEGER NOT NULL,
  puzzle_rating INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE solved_puzzles (
  puzzle_id TEXT PRIMARY KEY,
  solved_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL,
  result TEXT NOT NULL,
  detail TEXT NOT NULL,
  moves_count INTEGER NOT NULL,
  rating_delta INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE online_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  fen TEXT NOT NULL,
  moves_json TEXT NOT NULL DEFAULT '[]',
  white_token TEXT,
  black_token TEXT,
  host_color TEXT NOT NULL,
  time_minutes INTEGER NOT NULL,
  white_ms INTEGER NOT NULL,
  black_ms INTEGER NOT NULL,
  last_move_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  winner TEXT,
  end_reason TEXT,
  draw_offer_by TEXT,
  recorded_for_owner INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
