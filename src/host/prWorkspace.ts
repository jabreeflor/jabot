export interface PrTarget {
  repo: string;
  number: number;
  host?: string;
}
export interface PrAction extends PrTarget {
  action:
    | "comment"
    | "COMMENT"
    | "APPROVE"
    | "REQUEST_CHANGES"
    | "inline"
    | "merge"
    | "close"
    | "reopen"
    | "edit"
    | "reviewers"
    | "ready"
    | "draft";
  title?: string;
  reviewers?: string[];
  body?: string;
  sha?: string;
  method?: "merge" | "squash" | "rebase";
  path?: string;
  line?: number;
  side?: "LEFT" | "RIGHT";
}
/** A GitHub account as the REST API names it. */
export interface PrUser {
  login: string;
  avatar_url?: string;
}
/**
 * The author of a comment, review or pull request. GitHub answers `null` for
 * an account that has since been deleted (github.com draws it as "ghost"), so
 * every reader goes through `accountOf` rather than reaching for `.login`.
 */
export type PrAuthor = PrUser | null | undefined;
export interface PrComment {
  id: number;
  user: PrAuthor;
  author_association?: string;
  body: string;
  created_at?: string;
  submitted_at?: string;
  state?: string;
  path?: string;
  line?: number;
  html_url: string;
}
export interface PrFile {
  filename: string;
  previous_filename?: string;
  additions: number;
  deletions: number;
  status: string;
  patch?: string;
  blob_url: string;
}
export interface PrWorkspace {
  pr: {
    title: string;
    body: string | null;
    state: string;
    merged: boolean;
    draft: boolean;
    mergeable: boolean | null;
    mergeable_state: string;
    html_url: string;
    user: PrAuthor;
    head: { sha: string; ref: string };
    base: { ref: string };
    additions: number;
    deletions: number;
    changed_files: number;
    requested_reviewers: PrUser[];
    labels: { name: string; color?: string; description?: string | null }[];
    // Everything below is GitHub's REST answer passed straight through by
    // `pr/detail`; optional because older fixtures and hosts omit it.
    number?: number;
    created_at?: string;
    updated_at?: string;
    merged_at?: string | null;
    closed_at?: string | null;
    merged_by?: PrUser | null;
    merge_commit_sha?: string | null;
    author_association?: string;
    assignees?: PrUser[];
    requested_teams?: { name: string; slug?: string }[];
    commits?: number;
  };
  comments: PrComment[];
  reviews: PrComment[];
  inline: PrComment[];
  files: PrFile[];
  commits: {
    sha: string;
    html_url: string;
    commit: { message: string; author: { name: string; date?: string } };
    author?: PrUser | null;
  }[];
  checks: {
    check_runs: {
      id: number;
      name: string;
      status: string;
      conclusion: string | null;
      html_url: string;
      started_at?: string | null;
      completed_at?: string | null;
      app?: { name: string } | null;
    }[];
    total_count: number;
  } | null;
  statuses: {
    state: string;
    statuses: {
      id: number;
      context: string;
      state: string;
      target_url: string | null;
      description?: string | null;
      created_at?: string;
      updated_at?: string;
    }[];
    total_count: number;
  } | null;
  checksError: string | null;
}
