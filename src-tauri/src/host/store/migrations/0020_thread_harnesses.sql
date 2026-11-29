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
SELECT h.to_thread_id, src.harness_id, MIN(h.created_at)
  FROM handoffs h
  JOIN threads src ON src.id = h.from_thread_id
 WHERE TRIM(src.harness_id) != ''
 GROUP BY h.to_thread_id, src.harness_id;

INSERT OR IGNORE INTO thread_harnesses (thread_id, harness_id, first_seen_at)
SELECT h.to_thread_id, b.harness_id, MIN(h.created_at)
  FROM handoffs h
  JOIN bots b ON b.id = h.from_bot_id
 WHERE h.from_thread_id IS NULL
   AND TRIM(b.harness_id) != ''
 GROUP BY h.to_thread_id, b.harness_id;

INSERT OR IGNORE INTO thread_harnesses (thread_id, harness_id, first_seen_at)
SELECT thread_id, harness_id, created_at FROM session_receipts;
