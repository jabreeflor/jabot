//! Pick which bot sits in a pinned slot (JAB-008).
//!
//! "Replace" is about the slot at the top of the list, never about the bots
//! themselves: the host moves `pinned_order` and touches nothing else, so
//! both bots keep their conversations, settings and running sessions. The
//! card says that in one line, because "replace" on its own reads like it
//! might throw something away.
//!
//! Each candidate says what picking it will do before it is picked: a bot
//! that is already pinned trades places, one that is not takes the slot and
//! the replaced bot drops back into the list below.

import { Avatar } from "./avatar";
import { Modal } from "./Modal";
import type { Bot } from "./types";

function isPinned(bot: Bot): boolean {
  return bot.pinnedOrder !== undefined && bot.pinnedOrder !== null;
}

export function ReplacePinnedBotModal({
  bot,
  bots,
  busy = false,
  error,
  onReplace,
  onCancel,
  returnFocus,
}: {
  /** The pinned bot whose slot is being given away. */
  bot: Bot;
  /** The whole crew; Chief and `bot` itself are left out of the list. */
  bots: readonly Bot[];
  busy?: boolean;
  error?: string | null;
  onReplace: (withBotId: string) => void;
  onCancel: () => void;
  /** The bot row the menu was raised from (JAB-001). */
  returnFocus?: HTMLElement | null;
}) {
  const slot = (bot.pinnedOrder ?? 0) + 1;
  const candidates = bots.filter(
    (candidate) => !candidate.isChief && candidate.id !== bot.id,
  );

  return (
    <Modal
      title={`Replace ${bot.name}`}
      onClose={busy ? () => undefined : onCancel}
      className="replace-modal"
      returnFocus={returnFocus}
    >
      <p className="replace-lede">
        Choose who sits in pinned slot {slot}. Conversations, settings and
        running sessions stay with each bot.
      </p>
      {candidates.length === 0 ? (
        <p className="page-empty">There is no other bot to pin here yet.</p>
      ) : (
        <ul className="replace-list" aria-label="Bots">
          {candidates.map((candidate) => {
            const pinned = isPinned(candidate);
            const effect = pinned
              ? `Pinned in slot ${(candidate.pinnedOrder ?? 0) + 1} · trades places`
              : `Not pinned · takes slot ${slot}`;
            return (
              <li key={candidate.id}>
                <button
                  type="button"
                  className="replace-row"
                  disabled={busy}
                  aria-label={`${candidate.name} — ${effect}`}
                  onClick={() => onReplace(candidate.id)}
                >
                  <Avatar
                    name={candidate.name}
                    color={candidate.color}
                    image={candidate.image}
                    titled={false}
                  />
                  <span className="who">
                    <span className="nm">{candidate.name}</span>
                    <span className="say">{effect}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p className="modal-error" role="alert">
          {error}
        </p>
      )}
      <div className="macts">
        <button
          type="button"
          className="btn"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
      </div>
    </Modal>
  );
}
