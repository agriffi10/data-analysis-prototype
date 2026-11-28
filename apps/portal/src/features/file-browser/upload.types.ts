// Feature-scoped types for the multi-file upload queue: client-side queue
// state, bounded file concurrency, per-file progress/status, per-file cancel.

/**
 * queued → uploading → done | failed | cancelled, plus `collision` — a pause
 * awaiting the user's Overwrite/Rename decision before the file is written.
 * `collision` is the only non-`queued` state the concurrency gate must NOT
 * auto-start.
 */
export type UploadStatus = 'queued' | 'uploading' | 'collision' | 'done' | 'failed' | 'cancelled';

export type UploadItem = {
  /** Client-generated, index/name based — no Math.random in shared code. */
  id: string;
  file: File;
  /**
   * Destination bucket, captured at enqueue time — the queue is session-scoped
   * and spans connections, so each item carries its own bucket rather than
   * inheriting one from a provider prop.
   */
  bucket: string;
  /**
   * Destination key (prefix captured at enqueue time, so navigation never
   * re-targets an in-flight upload).
   */
  key: string;
  status: UploadStatus;
  /** Bytes uploaded so far. */
  loaded: number;
  /** File size in bytes. */
  total: number;
  /**
   * Whether the next upload attempt should overwrite an existing object. Set
   * when the user resolves a collision with Overwrite; otherwise the collision
   * guard HEAD-checks and pauses the item in `collision`.
   */
  overwrite: boolean;
  /** Failure / rejection reason (shown on the item's row in `UploadList`). */
  error?: string;
};

/** Files in flight at once; the rest stay `queued` until a slot frees. */
export const UPLOAD_CONCURRENCY = 3;

/**
 * How long progress reports are held after one is shown, in milliseconds. Half the progress bar's
 * 200 ms width transition, so the bar is never still waiting on a report when it finishes moving.
 */
export const UPLOAD_PROGRESS_FLUSH_MS = 100;

/**
 * How long finished uploads to one folder share a refresh of its listing, in milliseconds. The
 * first refreshes at once, so a single upload appears as soon as it did; a burst of small files
 * fills the listing in every two seconds instead of re-reading every loaded page per file.
 */
export const UPLOAD_LISTING_REFRESH_MS = 2_000;

/** Terminal states — eligible for dismiss / clear-finished (never re-started). */
export const TERMINAL_STATUSES: ReadonlySet<UploadStatus> = new Set<UploadStatus>(['done', 'failed', 'cancelled']);
