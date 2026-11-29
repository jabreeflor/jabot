-- Pinned bots (JAB-006, JAB-008).
--
-- A pinned bot sits directly under Chief in the sidebar's bot list, in the
-- order the user pinned it, and stays there across launches. The order is the
-- point — "Replace with different bot" swaps who sits in a *slot*, so a
-- boolean would lose the one fact the gesture is about.
--
-- NULL is the ordinary case and means "not pinned". The column lives on the
-- bot rather than in a separate table because a bot has at most one slot and
-- the slot goes when the bot does: deleting a bot takes its pin with it, with
-- no orphan row to clean up.
--
-- Chief is never pinned. It is already first, always, and pinning it would
-- give the list two ideas of what "top" means. The host refuses it; the
-- column does not have to.
--
-- The unique partial index is what keeps "two bots in slot 1" from ever being
-- written, whatever order the writes in `catalog.rs` happen to land in.

ALTER TABLE bots ADD COLUMN pinned_order INTEGER;

CREATE UNIQUE INDEX bots_pinned_order ON bots(pinned_order)
  WHERE pinned_order IS NOT NULL;
