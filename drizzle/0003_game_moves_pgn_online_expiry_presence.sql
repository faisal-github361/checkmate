ALTER TABLE games ADD COLUMN moves_json TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN pgn TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE games ADD COLUMN player_color TEXT;
--> statement-breakpoint
ALTER TABLE games ADD COLUMN time_minutes INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN expires_at INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN white_last_seen_at INTEGER;
--> statement-breakpoint
ALTER TABLE online_matches ADD COLUMN black_last_seen_at INTEGER;
