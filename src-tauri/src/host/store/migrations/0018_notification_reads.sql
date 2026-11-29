-- Persisted read markers for unified Notification Center items that are not
-- backed by an `inbox_events` row (e.g., synthesized schedule fires, PR
-- summaries, and live pending permission/interaction asks) (JAB-012).

CREATE TABLE notification_reads (
  notification_id TEXT PRIMARY KEY,
  read_at         TEXT NOT NULL
);
