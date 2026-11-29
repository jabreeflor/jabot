/**
 * In-app Kanban Board (JAB-015): columns, dev & non-dev cards, explicit status
 * moves (dropdown + drag-and-drop), filtering, linked thread/PR chips with live
 * activity, modal create/edit/delete, and host persistence hook.
 */
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BoardView } from "../views/BoardView";
import {
  BOARD_UNAVAILABLE_ERROR,
  initialBoardFixtures,
  useBoard,
  useBoardLinkedThreads,
} from "../views/board";
import { PullRequestsView } from "../views/PullRequestsView";
import { mergeBoards } from "../views/pulls";
import type {
  BoardCard,
  PullRequest,
  ThreadSummary,
} from "../components/types";
import type { BoardCardView, HostClient } from "../host";

const THREADS: ThreadSummary[] = [
  {
    id: "auth",
    folderId: "jabot-app",
    botId: "code",
    harnessId: "claude",
    title: "Auth migration",
    state: "active",
    foldPolicy: "default",
    runState: "running",
  },
];

const PRS: PullRequest[] = [
  {
    id: "pr-23",
    threadId: "auth",
    provider: "github",
    repo: "jabot-app",
    number: 23,
    url: "https://github.com/jabreeflor/jabot-app/pull/23",
    title: "Migrate auth to sessions",
    status: "open",
    checkState: "passing",
    updatedAt: "2026-08-20T13:52:00Z",
    additions: 214,
    deletions: 96,
  },
];

function renderBoard(over: Partial<Parameters<typeof BoardView>[0]> = {}) {
  const props = {
    cards: initialBoardFixtures(),
    threads: THREADS,
    pullRequests: PRS,
    onCreate: vi.fn(async () => undefined),
    onUpdate: vi.fn(async () => undefined),
    onMove: vi.fn(async () => undefined),
    onDelete: vi.fn(async () => undefined),
    onOpenThread: vi.fn(),
    onOpenPullRequests: vi.fn(),
    ...over,
  };
  render(<BoardView {...props} />);
  return props;
}

describe("BoardView", () => {
  it("renders all five kanban columns with card counts and dev + non-dev cards", () => {
    renderBoard();

    for (const label of [
      "Backlog",
      "Ready",
      "In progress",
      "In review",
      "Done",
    ]) {
      expect(
        screen.getByRole("region", { name: `${label} column` }),
      ).toBeInTheDocument();
    }

    expect(
      screen.getByRole("button", { name: "Finish session auth migration" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Book Q4 offsite venue & travel" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Renew passport before autumn trip" }),
    ).toBeInTheDocument();
  });

  it("shows linked session and PR live activity and navigates on click without mutating status", async () => {
    const props = renderBoard();

    const inProgress = screen.getByRole("region", {
      name: "In progress column",
    });
    const threadChip = within(inProgress).getByRole("button", {
      name: /Auth migration/,
    });
    expect(threadChip).toHaveTextContent("running");
    await userEvent.click(threadChip);
    expect(props.onOpenThread).toHaveBeenCalledWith("auth");

    const prChip = within(inProgress).getByRole("button", {
      name: /jabot-app#23/,
    });
    expect(prChip).toHaveTextContent("Needs review");
    await userEvent.click(prChip);
    expect(props.onOpenPullRequests).toHaveBeenCalledWith("pr-23");
    expect(props.onMove).not.toHaveBeenCalled();
  });

  it("degrades deleted linked sessions and missing PRs gracefully without altering card status", async () => {
    const props = renderBoard({
      threads: [],
      deletedThreadIds: new Set(["auth"]),
      pullRequests: [],
      pullsLoading: false,
    });

    const inProgress = screen.getByRole("region", {
      name: "In progress column",
    });
    // Card stays in its explicit column (In progress).
    expect(
      within(inProgress).getByRole("button", {
        name: "Finish session auth migration",
      }),
    ).toBeInTheDocument();
    expect(within(inProgress).getByText("Session deleted")).toBeInTheDocument();
    expect(within(inProgress).getByText("PR unavailable")).toBeInTheDocument();

    // Neither stale link is an active navigation trigger.
    expect(props.onOpenThread).not.toHaveBeenCalled();
    expect(props.onOpenPullRequests).not.toHaveBeenCalled();

    // Clearing stale links works explicitly without changing status.
    await userEvent.click(
      within(inProgress).getByRole("button", {
        name: "Clear deleted session link on Finish session auth migration",
      }),
    );
    expect(props.onUpdate).toHaveBeenCalledWith("card-auth", {
      linkedThreadId: null,
    });
    await userEvent.click(
      within(inProgress).getByRole("button", {
        name: "Clear unavailable PR link on Finish session auth migration",
      }),
    );
    expect(props.onUpdate).toHaveBeenCalledWith("card-auth", {
      linkedPrId: null,
      linkedPrLabel: null,
      linkedPrUrl: null,
    });
    expect(props.onMove).not.toHaveBeenCalled();
  });

  it("shows a host-unavailable state and disables writes when desktop storage is not connected", async () => {
    const onReconnect = vi.fn();
    renderBoard({
      cards: [],
      unavailable: true,
      unavailableMessage: "Connecting to SQLite…",
      onReconnect,
    });

    expect(screen.getByRole("button", { name: "New card" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Connecting to SQLite…",
    );
    await userEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("moves a card via keyboard-accessible status select and drag-and-drop", async () => {
    const props = renderBoard();

    const select = screen.getByLabelText(
      "Status for Book Q4 offsite venue & travel",
    );
    await userEvent.selectOptions(select, "in_progress");
    expect(props.onMove).toHaveBeenCalledWith("card-ops", "in_progress");

    const card = screen
      .getByRole("button", { name: "Finish session auth migration" })
      .closest("article") as HTMLElement;
    const doneCol = screen.getByRole("region", { name: "Done column" });
    const dataTransfer = {
      setData: vi.fn(),
      getData: vi.fn(() => "card-auth"),
      effectAllowed: "move",
      dropEffect: "move",
    };

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(doneCol, { dataTransfer });
    fireEvent.drop(doneCol, { dataTransfer });
    fireEvent.dragEnd(card);

    expect(props.onMove).toHaveBeenCalledWith("card-auth", "done");
  });

  it("filters by search, category pill, and priority", async () => {
    renderBoard();

    await userEvent.click(screen.getByRole("button", { name: "Ops" }));
    expect(
      screen.getByRole("button", { name: "Book Q4 offsite venue & travel" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Finish session auth migration" }),
    ).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    await userEvent.selectOptions(
      screen.getByLabelText("Filter by priority"),
      "P1",
    );
    expect(
      screen.getByRole("button", { name: "Finish session auth migration" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Book Q4 offsite venue & travel" }),
    ).toBeNull();

    await userEvent.selectOptions(
      screen.getByLabelText("Filter by priority"),
      "all",
    );
    await userEvent.type(
      screen.getByLabelText("Filter board cards"),
      "passport",
    );
    expect(
      screen.getByRole("button", { name: "Renew passport before autumn trip" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Finish session auth migration" }),
    ).toBeNull();
  });

  it("creates, edits, and deletes cards through the modal with confirmation", async () => {
    const props = renderBoard();

    // Create via column '+' button
    await userEvent.click(
      screen.getByRole("button", { name: "Add card to Backlog" }),
    );
    const createDialog = screen.getByRole("dialog", { name: "New board card" });
    await userEvent.type(
      within(createDialog).getByLabelText("Title"),
      "Draft hiring rubric",
    );
    await userEvent.type(
      within(createDialog).getByLabelText("Description & notes"),
      "Align engineering & design rubric",
    );
    await userEvent.selectOptions(
      within(createDialog).getByLabelText("Category"),
      "Ops",
    );
    await userEvent.click(
      within(createDialog).getByRole("button", { name: "P1" }),
    );
    await userEvent.selectOptions(
      within(createDialog).getByLabelText("Linked session"),
      "auth",
    );
    await userEvent.selectOptions(
      within(createDialog).getByLabelText("Linked pull request"),
      "pr-23",
    );
    await userEvent.click(
      within(createDialog).getByRole("button", { name: "Create card" }),
    );

    expect(props.onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Draft hiring rubric",
        description: "Align engineering & design rubric",
        status: "backlog",
        category: "Ops",
        priority: "P1",
        linkedThreadId: "auth",
        linkedPrId: "pr-23",
        linkedPrLabel: "jabot-app#23",
      }),
    );

    // Edit & Delete with confirmation
    await userEvent.click(
      screen.getByRole("button", { name: "Book Q4 offsite venue & travel" }),
    );
    const editDialog = screen.getByRole("dialog", { name: "Edit board card" });
    await userEvent.clear(within(editDialog).getByLabelText("Title"));
    await userEvent.click(
      within(editDialog).getByRole("button", { name: "Save changes" }),
    );
    expect(within(editDialog).getByRole("alert")).toHaveTextContent(
      "Give this card a title.",
    );

    await userEvent.type(
      within(editDialog).getByLabelText("Title"),
      "Book Q4 offsite venue (updated)",
    );
    await userEvent.click(
      within(editDialog).getByRole("button", { name: "Save changes" }),
    );
    expect(props.onUpdate).toHaveBeenCalledWith(
      "card-ops",
      expect.objectContaining({
        title: "Book Q4 offsite venue (updated)",
      }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Book Q4 offsite venue & travel" }),
    );
    const deleteDialog = screen.getByRole("dialog", {
      name: "Edit board card",
    });
    await userEvent.click(
      within(deleteDialog).getByRole("button", { name: "Delete" }),
    );
    expect(props.onDelete).not.toHaveBeenCalled();
    await userEvent.click(
      within(deleteDialog).getByRole("button", { name: "Keep card" }),
    );
    await userEvent.click(
      within(deleteDialog).getByRole("button", { name: "Delete" }),
    );
    await userEvent.click(
      within(deleteDialog).getByRole("button", { name: "Confirm delete" }),
    );
    expect(props.onDelete).toHaveBeenCalledWith("card-ops");
  });
});

describe("useBoard hook", () => {
  function BoardHarness({
    client,
    fixtures,
  }: {
    client: HostClient | null;
    fixtures: boolean;
  }) {
    const board = useBoard(client, fixtures);
    const links = useBoardLinkedThreads(client, board.cards, THREADS);
    return (
      <BoardView
        cards={board.cards ?? []}
        threads={links.threads}
        deletedThreadIds={links.deletedThreadIds}
        resolvingThreadIds={links.resolvingThreadIds}
        pullRequests={PRS}
        loading={board.loading}
        unavailable={board.unavailable}
        error={board.error}
        onCreate={board.create}
        onUpdate={board.update}
        onMove={board.move}
        onDelete={board.remove}
        onOpenThread={vi.fn()}
        onOpenPullRequests={vi.fn()}
      />
    );
  }

  it("supports full local CRUD when running without a host", async () => {
    render(<BoardHarness client={null} fixtures={true} />);

    await userEvent.click(screen.getByRole("button", { name: "New card" }));
    await userEvent.type(screen.getByLabelText("Title"), "Local task");
    await userEvent.click(screen.getByRole("button", { name: "Create card" }));

    expect(
      await screen.findByRole("button", { name: "Local task" }),
    ).toBeInTheDocument();

    await userEvent.selectOptions(
      screen.getByLabelText("Status for Local task"),
      "done",
    );
    const doneCol = screen.getByRole("region", { name: "Done column" });
    expect(
      within(doneCol).getByRole("button", { name: "Local task" }),
    ).toBeInTheDocument();

    // Edit & delete local card
    await userEvent.click(
      within(doneCol).getByRole("button", { name: "Local task" }),
    );
    const editDialog = screen.getByRole("dialog", { name: "Edit board card" });
    await userEvent.clear(within(editDialog).getByLabelText("Title"));
    await userEvent.type(
      within(editDialog).getByLabelText("Title"),
      "Local task edited",
    );
    await userEvent.click(
      within(editDialog).getByRole("button", { name: "Save changes" }),
    );
    expect(
      await within(doneCol).findByRole("button", { name: "Local task edited" }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(doneCol).getByRole("button", { name: "Local task edited" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm delete" }),
    );
    expect(
      within(doneCol).queryByRole("button", { name: "Local task edited" }),
    ).toBeNull();
  });

  it("shows an error alert when the host fails to load board cards", async () => {
    const client = {
      listBoardCards: vi.fn(async () => {
        throw new Error("board store offline");
      }),
      createBoardCard: vi.fn(),
      updateBoardCard: vi.fn(),
      deleteBoardCard: vi.fn(),
    } as unknown as HostClient;

    render(<BoardHarness client={client} fixtures={false} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "board store offline",
    );
  });

  it("reads and persists board cards through the host client", async () => {
    const stored: BoardCardView[] = [
      {
        id: "host-1",
        title: "Host persisted card",
        description: "Loaded from SQLite",
        status: "ready",
        category: "Dev",
        priority: "P1",
        sortOrder: 0,
        createdAt: "2026-08-20T10:00:00Z",
        updatedAt: "2026-08-20T10:00:00Z",
      },
    ];
    const client = {
      listBoardCards: vi.fn(async () => ({ cards: [...stored] })),
      createBoardCard: vi.fn(async (params) => {
        const created: BoardCardView = {
          id: "host-2",
          title: params.title,
          description: params.description ?? "",
          status: params.status ?? "backlog",
          category: params.category ?? "Dev",
          priority: params.priority ?? "P2",
          linkedThreadId: params.linkedThreadId,
          linkedPrId: params.linkedPrId,
          linkedPrLabel: params.linkedPrLabel,
          linkedPrUrl: params.linkedPrUrl,
          sortOrder: 1,
          createdAt: "2026-08-20T11:00:00Z",
          updatedAt: "2026-08-20T11:00:00Z",
        };
        stored.push(created);
        return created;
      }),
      updateBoardCard: vi.fn(async (params) => {
        const idx = stored.findIndex((c) => c.id === params.cardId);
        const updated: BoardCardView = {
          ...stored[idx],
          ...params,
          linkedThreadId:
            params.linkedThreadId === null
              ? undefined
              : (params.linkedThreadId ?? stored[idx].linkedThreadId),
          linkedPrId:
            params.linkedPrId === null
              ? undefined
              : (params.linkedPrId ?? stored[idx].linkedPrId),
        } as BoardCardView;
        stored[idx] = updated;
        return updated;
      }),
      deleteBoardCard: vi.fn(async ({ cardId }) => {
        const idx = stored.findIndex((c) => c.id === cardId);
        if (idx >= 0) stored.splice(idx, 1);
        return { cardId, deleted: true };
      }),
    } as unknown as HostClient;

    render(<BoardHarness client={client} fixtures={false} />);

    expect(
      await screen.findByRole("button", { name: "Host persisted card" }),
    ).toBeInTheDocument();

    await userEvent.selectOptions(
      screen.getByLabelText("Status for Host persisted card"),
      "in_review",
    );
    await waitFor(() =>
      expect(client.updateBoardCard).toHaveBeenCalledWith({
        cardId: "host-1",
        status: "in_review",
      }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Host persisted card" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm delete" }),
    );
    await waitFor(() =>
      expect(client.deleteBoardCard).toHaveBeenCalledWith({
        cardId: "host-1",
      }),
    );
  });

  it("refuses local-only writes in desktop mode when client is null before SQLite connects", async () => {
    let captured: ReturnType<typeof useBoard> | null = null;
    function Capture() {
      const state = useBoard(null, false);
      captured = state;
      return (
        <BoardView
          cards={state.cards ?? []}
          unavailable={state.unavailable}
          error={state.error}
          onCreate={state.create}
          onUpdate={state.update}
          onMove={state.move}
          onDelete={state.remove}
          onOpenThread={vi.fn()}
          onOpenPullRequests={vi.fn()}
        />
      );
    }

    render(<Capture />);
    expect(captured!.unavailable).toBe(true);
    expect(captured!.ready).toBe(false);
    expect(captured!.cards).toBeNull();
    expect(screen.getByRole("button", { name: "New card" })).toBeDisabled();

    await expect(
      captured!.create({
        title: "Should not save ephemerally",
        description: "",
        status: "ready",
        category: "Dev",
        priority: "P2",
      }),
    ).rejects.toThrow(BOARD_UNAVAILABLE_ERROR);
    await expect(captured!.update("x", { title: "nope" })).rejects.toThrow(
      BOARD_UNAVAILABLE_ERROR,
    );
    await expect(captured!.remove("x")).rejects.toThrow(
      BOARD_UNAVAILABLE_ERROR,
    );
    expect(await captured!.move("x", "done")).toBe(false);
  });

  it("resolves folded, archived, and deleted linked sessions beyond sidebar rows", async () => {
    const cards: BoardCard[] = [
      {
        id: "c-folded",
        title: "Folded work",
        description: "",
        status: "in_progress",
        category: "Dev",
        priority: "P1",
        linkedThreadId: "t-folded",
        sortOrder: 0,
        createdAt: "2026-08-20T10:00:00Z",
        updatedAt: "2026-08-20T10:00:00Z",
      },
      {
        id: "c-archived",
        title: "Archived work",
        description: "",
        status: "in_review",
        category: "Dev",
        priority: "P2",
        linkedThreadId: "t-archived",
        sortOrder: 0,
        createdAt: "2026-08-20T10:00:00Z",
        updatedAt: "2026-08-20T10:00:00Z",
      },
      {
        id: "c-deleted",
        title: "Deleted session card",
        description: "",
        status: "ready",
        category: "Dev",
        priority: "P3",
        linkedThreadId: "t-deleted",
        sortOrder: 0,
        createdAt: "2026-08-20T10:00:00Z",
        updatedAt: "2026-08-20T10:00:00Z",
      },
    ];
    const client = {
      threadState: vi.fn(async ({ threadId }: { threadId: string }) => {
        if (threadId === "t-folded") {
          return {
            threadId: "t-folded",
            title: "Folded migration",
            state: "folded",
            foldPolicy: "default",
            cwd: "/tmp",
            harnessId: "claude",
            process: {
              connected: true,
              acpState: "running",
              pendingPermissions: 0,
              resumable: true,
            },
            runs: [],
            unread: 0,
          };
        }
        if (threadId === "t-archived") {
          return {
            threadId: "t-archived",
            title: "Archived spike",
            state: "archived",
            foldPolicy: "default",
            cwd: "/tmp",
            harnessId: "claude",
            process: {
              connected: false,
              acpState: "idle",
              pendingPermissions: 0,
              resumable: false,
            },
            runs: [],
            unread: 0,
          };
        }
        return {
          threadId: "t-deleted",
          title: "Gone",
          state: "deleted",
          deletedAt: "2026-08-20T12:00:00Z",
          foldPolicy: "default",
          cwd: "/tmp",
          harnessId: "claude",
          process: {
            connected: false,
            acpState: "idle",
            pendingPermissions: 0,
            resumable: false,
          },
          runs: [],
          unread: 0,
        };
      }),
    } as unknown as HostClient;

    function LinkedHarness() {
      const links = useBoardLinkedThreads(client, cards, []);
      return (
        <BoardView
          cards={cards}
          threads={links.threads}
          deletedThreadIds={links.deletedThreadIds}
          resolvingThreadIds={links.resolvingThreadIds}
          pullRequests={PRS}
          onCreate={vi.fn(async () => undefined)}
          onUpdate={vi.fn(async () => undefined)}
          onMove={vi.fn(async () => true)}
          onDelete={vi.fn(async () => undefined)}
          onOpenThread={vi.fn()}
          onOpenPullRequests={vi.fn()}
        />
      );
    }

    render(<LinkedHarness />);
    expect(
      await screen.findByRole("button", { name: /Folded migration.*sleeping/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Archived spike.*archived/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("Session deleted")).toBeInTheDocument();
    // Card status remains Ready despite linked session deletion.
    const readyCol = screen.getByRole("region", { name: "Ready column" });
    expect(
      within(readyCol).getByRole("button", { name: "Deleted session card" }),
    ).toBeInTheDocument();
  });

  it("restores focus to the moved card's status select and scrolls it into view after changing columns", async () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    render(<BoardHarness client={null} fixtures={true} />);

    const initialSelect = screen.getByLabelText(
      "Status for Book Q4 offsite venue & travel",
    );
    initialSelect.focus();
    expect(initialSelect).toHaveFocus();

    await userEvent.selectOptions(initialSelect, "done");

    const doneCol = screen.getByRole("region", { name: "Done column" });
    const movedSelect = within(doneCol).getByLabelText(
      "Status for Book Q4 offsite venue & travel",
    );
    expect(movedSelect).toHaveFocus();
    expect(scrollSpy).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
    });
  });

  it("opens the specific PR workspace when PullRequestsView receives initialPrId", () => {
    render(
      <PullRequestsView
        pullRequests={PRS}
        initialPrId="pr-23"
        onOpenThread={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: /Migrate auth to sessions/ }),
    ).toBeInTheDocument();
  });

  it("keeps a pr/mine Board PR link active when JaBot later links the same PR to a session with a database ID", async () => {
    const minePr: PullRequest = {
      id: "github:jabreeflor/jabot-app#23",
      provider: "github",
      repo: "jabreeflor/jabot-app",
      number: 23,
      url: "https://github.com/jabreeflor/jabot-app/pull/23",
      title: "Migrate auth to sessions",
      status: "open",
      checkState: "passing",
      reviewState: "review_required",
      updatedAt: "2026-08-20T14:00:00Z",
      additions: 214,
      deletions: 96,
    };
    const sessionLinkedPr: PullRequest = {
      ...minePr,
      id: "pr-db-42",
      threadId: "auth",
      updatedAt: "2026-08-20T13:55:00Z",
    };
    // mergeBoards replaces the synthetic pr/mine ID with the database ID while
    // keeping URL and (provider, repo, number) identical.
    const mergedPrs = mergeBoards([sessionLinkedPr], [minePr]);
    expect(mergedPrs).toHaveLength(1);
    expect(mergedPrs[0].id).toBe("pr-db-42");

    const cardWithMineLink: BoardCard = {
      id: "card-pr-mine",
      title: "Ship auth migration",
      description: "Linked originally from pr/mine",
      status: "in_review",
      category: "Dev",
      priority: "P1",
      linkedPrId: "github:jabreeflor/jabot-app#23",
      linkedPrLabel: "jabreeflor/jabot-app#23",
      linkedPrUrl: "https://github.com/jabreeflor/jabot-app/pull/23",
      sortOrder: 0,
      createdAt: "2026-08-20T12:00:00Z",
      updatedAt: "2026-08-20T12:00:00Z",
    };

    const props = renderBoard({
      cards: [cardWithMineLink],
      pullRequests: mergedPrs,
    });

    // Link resolves cleanly to the merged DB PR instead of degrading to "PR unavailable".
    expect(screen.queryByText("PR unavailable")).not.toBeInTheDocument();
    const prChip = screen.getByRole("button", {
      name: /jabreeflor\/jabot-app#23/,
    });
    await userEvent.click(prChip);
    expect(props.onOpenPullRequests).toHaveBeenCalledWith("pr-db-42");

    // Opening the edit modal also binds the select to the live DB PR (no unavailable fallback).
    await userEvent.click(
      screen.getByRole("button", { name: "Ship auth migration" }),
    );
    const editDialog = screen.getByRole("dialog", { name: "Edit board card" });
    const prSelect = within(editDialog).getByLabelText(
      "Linked pull request",
    ) as HTMLSelectElement;
    expect(prSelect.value).toBe("pr-db-42");
    expect(within(editDialog).queryByText(/unavailable/)).toBeNull();
  });

  it("keeps a newly selected pr/mine PR identity across refresh before save without falling back to the card's previous PR", async () => {
    const pr23: PullRequest = {
      id: "pr-23",
      threadId: "auth",
      provider: "github",
      repo: "jabreeflor/jabot-app",
      number: 23,
      url: "https://github.com/jabreeflor/jabot-app/pull/23",
      title: "Migrate auth to sessions",
      status: "open",
      checkState: "passing",
      updatedAt: "2026-08-20T13:52:00Z",
      additions: 214,
      deletions: 96,
    };
    const pr24Mine: PullRequest = {
      id: "github:jabreeflor/jabot-app#24",
      provider: "github",
      repo: "jabreeflor/jabot-app",
      number: 24,
      url: "https://github.com/jabreeflor/jabot-app/pull/24",
      title: "Harden board persistence",
      status: "open",
      checkState: "passing",
      updatedAt: "2026-08-20T14:00:00Z",
      additions: 80,
      deletions: 12,
    };
    const pr24Db: PullRequest = {
      ...pr24Mine,
      id: "pr-db-24",
      threadId: "board-thread",
      updatedAt: "2026-08-20T14:05:00Z",
    };

    const cardLinkedTo23: BoardCard = {
      id: "card-auth",
      title: "Finish session auth migration",
      description: "Currently linked to PR #23",
      status: "in_progress",
      category: "Dev",
      priority: "P1",
      linkedPrId: "pr-23",
      linkedPrLabel: "jabreeflor/jabot-app#23",
      linkedPrUrl: "https://github.com/jabreeflor/jabot-app/pull/23",
      sortOrder: 0,
      createdAt: "2026-08-20T12:00:00Z",
      updatedAt: "2026-08-20T12:00:00Z",
    };

    const onUpdate = vi.fn(async () => undefined);
    const baseProps = {
      cards: [cardLinkedTo23],
      threads: THREADS,
      onCreate: vi.fn(async () => undefined),
      onUpdate,
      onMove: vi.fn(async () => undefined),
      onDelete: vi.fn(async () => undefined),
      onOpenThread: vi.fn(),
      onOpenPullRequests: vi.fn(),
    };

    const { rerender } = render(
      <BoardView {...baseProps} pullRequests={[pr23, pr24Mine]} />,
    );

    // Open edit modal on the card linked to PR #23 and select PR #24 (pr/mine ID).
    await userEvent.click(
      screen.getByRole("button", { name: "Finish session auth migration" }),
    );
    const editDialog = screen.getByRole("dialog", { name: "Edit board card" });
    const prSelect = within(editDialog).getByLabelText(
      "Linked pull request",
    ) as HTMLSelectElement;
    expect(prSelect.value).toBe("pr-23");

    await userEvent.selectOptions(prSelect, "github:jabreeflor/jabot-app#24");
    expect(prSelect.value).toBe("github:jabreeflor/jabot-app#24");

    // Before clicking Save, pullRequests refreshes so PR #24 transitions to its DB ID.
    rerender(
      <BoardView
        {...baseProps}
        pullRequests={mergeBoards([pr23, pr24Db], [pr24Mine])}
      />,
    );

    // Dropdown stays bound to PR #24's live DB ID with no unavailable fallback.
    expect(prSelect.value).toBe("pr-db-24");
    expect(within(editDialog).queryByText(/unavailable/)).toBeNull();

    // Save resolves to PR #24's live DB ID, URL, and label — never PR #23's.
    await userEvent.click(
      within(editDialog).getByRole("button", { name: "Save changes" }),
    );
    expect(onUpdate).toHaveBeenCalledWith(
      "card-auth",
      expect.objectContaining({
        linkedPrId: "pr-db-24",
        linkedPrLabel: "jabreeflor/jabot-app#24",
        linkedPrUrl: "https://github.com/jabreeflor/jabot-app/pull/24",
      }),
    );

    // Even if PR #24 disappears from pullRequests before Save, never fall back to PR #23.
    onUpdate.mockClear();
    rerender(<BoardView {...baseProps} pullRequests={[pr23, pr24Mine]} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Finish session auth migration" }),
    );
    const editDialog2 = screen.getByRole("dialog", { name: "Edit board card" });
    const prSelect2 = within(editDialog2).getByLabelText(
      "Linked pull request",
    ) as HTMLSelectElement;
    await userEvent.selectOptions(prSelect2, "github:jabreeflor/jabot-app#24");
    rerender(<BoardView {...baseProps} pullRequests={[pr23]} />);

    expect(
      within(editDialog2).getByText("jabreeflor/jabot-app#24 (unavailable)"),
    ).toBeInTheDocument();
    await userEvent.click(
      within(editDialog2).getByRole("button", { name: "Save changes" }),
    );
    expect(onUpdate).toHaveBeenCalledWith(
      "card-auth",
      expect.objectContaining({
        linkedPrId: "github:jabreeflor/jabot-app#24",
        linkedPrLabel: "jabreeflor/jabot-app#24",
        linkedPrUrl: "https://github.com/jabreeflor/jabot-app/pull/24",
      }),
    );
  });
});

// Keep type import used
export type _BoardCardCheck = BoardCard;
