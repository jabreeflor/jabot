//! New Chat's workspace entry point: Open folder (JAB-024).
//!
//! The GitHub repository button, its loaded-repository list and "Load more
//! repositories" are gone. They cloned into a folder as a side effect of
//! starting a chat, which is a workflow of its own — it gets defined
//! separately rather than squeezed under the composer. Registered folders are
//! still one click away in the workspace chip; this is how a new one joins.

import { FolderIcon } from "./Icon";

export interface WorkspaceActions {
  /** Native folder chooser. Resolves the registered folder id, or null when
      the chooser was cancelled. */
  pickFolder: () => Promise<string | null>;
}

export function WorkspacePicker({
  onChange,
  actions,
  busy,
  run,
}: {
  onChange: (id: string) => void;
  actions?: WorkspaceActions;
  busy: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
}) {
  return (
    <>
      <div className="newchat-pills">
        <button
          type="button"
          className="newchat-pill accent"
          disabled={busy || !actions}
          onClick={() =>
            void run(async () => {
              const picked = await actions!.pickFolder();
              if (picked) onChange(picked);
            })
          }
        >
          <FolderIcon open />
          Open folder
        </button>
      </div>
      {!actions && (
        <p className="workspace-hint">
          Open the desktop app to browse for a folder.
        </p>
      )}
    </>
  );
}
