CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  rapid INTEGER NOT NULL DEFAULT 100,
  blitz INTEGER NOT NULL DEFAULT 100,
  bullet INTEGER NOT NULL DEFAULT 100,
  puzzle_rating INTEGER NOT NULL DEFAULT 1005,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);
--> statement-breakpoint
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE matchmaking_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL UNIQUE,
  username TEXT NOT NULL,
  time_minutes INTEGER NOT NULL,
  rating INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'searching',
  match_code TEXT,
  match_token TEXT,
  matched_with_account_id INTEGER,
  enqueued_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE account_solved_puzzles (
  account_id INTEGER NOT NULL,
  puzzle_id TEXT NOT NULL,
  solved_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, puzzle_id)
);
--> statement-breakpoint
ALTER TABLE games ADD COLUMN account_id INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN kind TEXT NOT NULL DEFAULT 'friend';
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN white_account_id INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN black_account_id INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN white_username TEXT;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN black_username TEXT;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN white_rating_before INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN black_rating_before INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN white_rating_delta INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN black_rating_delta INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN recorded INTEGER NOT NULL DEFAULT 0;
