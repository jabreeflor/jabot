-- In-app Kanban Board cards (JAB-015).
--
-- Supports both dev and non-dev tasks alongside optional links to Jabot
-- sessions/threads and pull requests. Card status is explicit and never
-- silently auto-mutated by linked activity.

CREATE TABLE board_cards (
  id               TEXT PRIMARY KEY,
  title            TEXT NOT NULL,
  description      TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'backlog'
                     CHECK (status IN ('backlog', 'ready', 'in_progress', 'in_review', 'done')),
  category         TEXT NOT NULL DEFAULT 'Dev',
  priority         TEXT NOT NULL DEFAULT 'P2'
                     CHECK (priority IN ('P1', 'P2', 'P3')),
  linked_thread_id TEXT,
  linked_pr_id     TEXT,
  linked_pr_label  TEXT,
  linked_pr_url    TEXT,
  sort_order       INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);

CREATE INDEX board_cards_status_order ON board_cards(status, sort_order, created_at);
