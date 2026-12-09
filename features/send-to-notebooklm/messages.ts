export const NOTEBOOKLM_FEATURE_ID = 'send-to-notebooklm';

/** Keyboard shortcut command (declared in wxt.config.ts manifest `commands`). */
export const NOTEBOOKLM_SEND_COMMAND = 'notebooklm-send-page';
export const NOTEBOOKLM_SEND_DEFAULT_SHORTCUT = 'Alt+L';

/** Popup / 小T → background: send a tab's page to NotebookLM. */
export const NOTEBOOKLM_SEND = 'notebooklm:send';

/** `page`: the link (YouTube as a video, B站 videos as their subtitles); `text`: the page's visible text. */
export type NotebookLmSendMode = 'page' | 'text';

export interface NotebookLmSendRequest {
  type: typeof NOTEBOOKLM_SEND;
  mode: NotebookLmSendMode;
  /** Defaults to the sender's tab (小T). */
  tabId?: number;
  /** Reply once sent (小T shows the result); otherwise reply at once and report with a notification. */
  wait?: boolean;
}

export type NotebookLmSendResult =
  | { ok: true; message: string; notebookUrl: string }
  | { ok: false; error: string; /** Set when signing in to NotebookLM would fix it. */ loginUrl?: string };
