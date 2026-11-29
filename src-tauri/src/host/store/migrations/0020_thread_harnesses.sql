-- Participating harnesses per thread (JAB-019).
--
-- A thread starts with `threads.harness_id` and may accumulate additional
-- harnesses over its lifetime (handoff across bots on different harnesses,
-- branching from a multi-harness thread, or switching/reattaching on another
-- engine). Ordering by `(first_seen_at, rowid)` keeps badge order stable.

CREATE TABLE thread_harnesses (
  thread_id     TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  harness_id    TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (thread_id, harness_id)
);

CREATE INDEX thread_harnesses_thread ON thread_harnesses(thread_id, first_seen_at);

INSERT OR IGNORE INTO thread_harnesses (thread_id, harness_id, first_seen_at)
SELECT id, harness_id, created_at FROM threads;

INSERT OR IGNORE INTO thread_harnesses (thread_id, harness_id, first_seen_at)
SELECT thread_id, harness_id, created_at FROM session_receipts;
