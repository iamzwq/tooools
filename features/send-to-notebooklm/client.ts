/**
 * NotebookLM client that works like its web app: the `batchexecute` RPCs on notebook.google.com,
 * signed in with the browser's Google login cookies. The RPCs are undocumented; their payloads follow
 * notebooklm-py (github.com/teng-lin/notebooklm-py), which keeps up with Google's changes.
 */

export const NOTEBOOKLM_ORIGIN = 'https://notebook.google.com';

const RPC_LIST_NOTEBOOKS = 'wXbhsf';
const RPC_CREATE_NOTEBOOK = 'CCqFvf';
const RPC_ADD_SOURCE = 'izAoDd';

const LIST_ACCOUNTS_URL =
  'https://accounts.google.com/ListAccounts?json=standard&source=ogb&md=1&cc=1&mn=1&mo=1&gpsia=1&fwput=860&listPages=1&origin=https%3A%2F%2Fwww.google.com';

/** How long the page tokens that sign RPCs are reused before being fetched again. */
const SESSION_TTL_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const ROLE_VIEWER = 3;
const UNTITLED = '未命名笔记本';
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** gRPC status codes NotebookLM reports for failed RPCs. */
export const RpcStatus = {
  InvalidArgument: 3,
  NotFound: 5,
  PermissionDenied: 7,
  ResourceExhausted: 8,
  Unauthenticated: 16,
} as const;

const STATUS_MESSAGES: Record<number, string> = {
  [RpcStatus.InvalidArgument]: 'NotebookLM 拒绝了这个请求',
  [RpcStatus.NotFound]: '找不到这个笔记本',
  [RpcStatus.PermissionDenied]: '没有权限修改这个笔记本',
  [RpcStatus.ResourceExhausted]: '已达到 NotebookLM 的使用上限，请稍后再试',
  [RpcStatus.Unauthenticated]: 'NotebookLM 登录已失效',
};

export class NotebookLmError extends Error {
  /** gRPC status of a failed RPC. */
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'NotebookLmError';
    this.status = status;
  }
}

/** Not signed in to NotebookLM with the chosen account. */
export class NotebookLmAuthError extends NotebookLmError {
  constructor(account: string | null) {
    super(
      account
        ? `浏览器中没有登录 ${account}，请先登录该 Google 账号并打开一次 NotebookLM`
        : '还没有登录 NotebookLM，请先在浏览器中登录 Google 账号并打开一次 NotebookLM',
      RpcStatus.Unauthenticated,
    );
    this.name = 'NotebookLmAuthError';
  }
}

export interface NotebookLmNotebook {
  id: string;
  title: string;
  emoji: string | null;
  sourceCount: number;
}

export interface GoogleAccount {
  email: string;
  name: string | null;
}

export type NotebookLmSource =
  | { kind: 'url'; url: string }
  | { kind: 'youtube'; url: string }
  | { kind: 'text'; title: string; text: string };

/** Tokens from the NotebookLM page that sign each RPC. */
interface Session {
  origin: string;
  /** CSRF token (`SNlM0e`). */
  at: string;
  /** Build label (`cfb2h`). */
  bl: string | null;
  /** Session id (`FdrFJe`). */
  sid: string | null;
}

const sessions = new Map<string, { session: Promise<Session>; expires: number }>();

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function request(url: string | URL, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, credentials: 'include', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') throw new NotebookLmError('连接 NotebookLM 超时，请检查网络');
    throw new NotebookLmError(`无法连接 NotebookLM：${errorMessage(err)}`);
  }
}

/** Reads a string from the page's `WIZ_global_data`, e.g. `"SNlM0e":"…"`. */
function wizField(html: string, key: string): string | null {
  const match = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`).exec(html);
  if (!match?.[1]) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return match[1];
  }
}

export function notebookLmHomeUrl(account: string | null): string {
  const url = new URL('/', NOTEBOOKLM_ORIGIN);
  if (account) url.searchParams.set('authuser', account);
  return url.href;
}

async function loadSession(account: string | null): Promise<Session> {
  const res = await request(notebookLmHomeUrl(account));
  let landed: URL;
  try {
    landed = new URL(res.url);
  } catch {
    landed = new URL(NOTEBOOKLM_ORIGIN);
  }
  // Signed out, Google sends the page to its sign-in flow or the product's marketing site.
  if (landed.hostname === 'accounts.google.com' || !landed.hostname.endsWith('.google.com')) {
    if (landed.searchParams.get('location') === 'unsupported') {
      throw new NotebookLmError('NotebookLM 不支持当前网络所在的地区，请切换网络（代理节点）后重试');
    }
    throw new NotebookLmAuthError(account);
  }
  if (!res.ok) throw new NotebookLmError(`打开 NotebookLM 失败（HTTP ${res.status}）`);
  const html = await res.text();
  const at = wizField(html, 'SNlM0e');
  if (!at) throw new NotebookLmAuthError(account);
  return { origin: landed.origin, at, bl: wizField(html, 'cfb2h'), sid: wizField(html, 'FdrFJe') };
}

/**
 * Extracts one RPC's result from a `batchexecute` reply: `)]}'`, then JSON chunks on their own lines
 * (each after a line with its length). The result is JSON-encoded again inside a `wrb.fr` frame.
 */
export function parseBatchResponse(text: string, rpcId: string): unknown {
  const frames: unknown[][] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('[')) continue;
    try {
      const chunk: unknown = JSON.parse(line);
      if (Array.isArray(chunk)) for (const frame of chunk) if (Array.isArray(frame)) frames.push(frame);
    } catch {
      // Not a JSON chunk.
    }
  }
  const frame = frames.find((f) => f[0] === 'wrb.fr' && f[1] === rpcId);
  if (frame && typeof frame[2] === 'string') {
    try {
      return JSON.parse(frame[2]);
    } catch {
      throw new NotebookLmError('NotebookLM 返回了无法识别的数据');
    }
  }
  // A failed RPC has no result, and its status at index 5 as `[code]`.
  const status = frame && Array.isArray(frame[5]) && typeof frame[5][0] === 'number' ? frame[5][0] : undefined;
  if (status !== undefined) throw new NotebookLmError(STATUS_MESSAGES[status] ?? `NotebookLM 请求失败（错误码 ${status}）`, status);
  throw new NotebookLmError(frames.some((f) => f[0] === 'er') ? 'NotebookLM 请求失败' : 'NotebookLM 没有返回结果');
}

/** Notebooks from `wXbhsf`, most recently viewed first. Rows: `[title, sources, id, emoji, _, [role, …], …]`. */
export function parseNotebookList(payload: unknown): NotebookLmNotebook[] {
  const rows: unknown[] = Array.isArray(payload) && Array.isArray(payload[0]) ? payload[0] : [];
  const notebooks: NotebookLmNotebook[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[2] !== 'string' || !row[2]) continue;
    // Viewers of a shared notebook can't add sources to it.
    if (Array.isArray(row[5]) && row[5][0] === ROLE_VIEWER) continue;
    notebooks.push({
      id: row[2],
      title: (typeof row[0] === 'string' ? row[0].replace('thought\n', '') : '').trim() || UNTITLED,
      emoji: typeof row[3] === 'string' && row[3] ? row[3] : null,
      sourceCount: Array.isArray(row[1]) ? row[1].length : 0,
    });
  }
  return notebooks;
}

/** The request options the web app appends to notebook and source writes; older shapes are rejected. */
function requestContext(): unknown[] {
  return [2, null, null, [1, null, null, null, null, null, null, null, null, null, [1]]];
}

/** One `UserContent` entry for `izAoDd`. */
export function sourceSpec(source: NotebookLmSource): unknown[] {
  const spec: unknown[] = Array.from({ length: 11 }, () => null);
  spec[10] = 1;
  if (source.kind === 'url') spec[2] = [source.url];
  else if (source.kind === 'youtube') spec[7] = [source.url];
  else {
    spec[1] = [source.title, source.text];
    spec[3] = 2;
  }
  return spec;
}

export class NotebookLmClient {
  /** Email of the Google account; null for the browser's default one. */
  readonly account: string | null;

  constructor(account: string | null = null) {
    this.account = account;
  }

  private session(fresh: boolean): Promise<Session> {
    const key = this.account ?? '';
    const cached = sessions.get(key);
    if (!fresh && cached && cached.expires > Date.now()) return cached.session;
    const session = loadSession(this.account);
    sessions.set(key, { session, expires: Date.now() + SESSION_TTL_MS });
    session.catch(() => {
      if (sessions.get(key)?.session === session) sessions.delete(key);
    });
    return session;
  }

  private async rpc(rpcId: string, params: unknown, sourcePath = '/'): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      const retry = attempt === 0;
      const session = await this.session(!retry);
      const url = new URL('/_/LabsTailwindUi/data/batchexecute', session.origin);
      url.searchParams.set('rpcids', rpcId);
      url.searchParams.set('source-path', sourcePath);
      if (session.bl) url.searchParams.set('bl', session.bl);
      if (session.sid) url.searchParams.set('f.sid', session.sid);
      url.searchParams.set('hl', navigator.language || 'en');
      url.searchParams.set('_reqid', String(100_000 + Math.floor(Math.random() * 900_000)));
      url.searchParams.set('rt', 'c');
      if (this.account) url.searchParams.set('authuser', this.account);

      const res = await request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: new URLSearchParams({
          'f.req': JSON.stringify([[[rpcId, JSON.stringify(params), null, 'generic']]]),
          at: session.at,
        }),
      });
      // Rejected tokens (e.g. the Google session was refreshed): sign again with fresh ones, once.
      if (retry && [400, 401, 403].includes(res.status)) continue;
      if (res.status === 401 || res.status === 403) throw new NotebookLmAuthError(this.account);
      if (res.status === 429) throw new NotebookLmError('请求太频繁了，请稍后再试', RpcStatus.ResourceExhausted);
      if (!res.ok) throw new NotebookLmError(`NotebookLM 请求失败（HTTP ${res.status}）`);
      try {
        return parseBatchResponse(await res.text(), rpcId);
      } catch (err) {
        if (err instanceof NotebookLmError && err.status === RpcStatus.Unauthenticated) {
          if (retry) continue;
          throw new NotebookLmAuthError(this.account);
        }
        throw err;
      }
    }
  }

  async listNotebooks(): Promise<NotebookLmNotebook[]> {
    return parseNotebookList(await this.rpc(RPC_LIST_NOTEBOOKS, [null, 1, null, [2]]));
  }

  async createNotebook(title: string): Promise<NotebookLmNotebook> {
    const payload = await this.rpc(RPC_CREATE_NOTEBOOK, [title, null, null, requestContext()]);
    const id = Array.isArray(payload) && typeof payload[2] === 'string' ? payload[2] : UUID_RE.exec(JSON.stringify(payload))?.[0];
    if (!id) throw new NotebookLmError('创建笔记本失败：NotebookLM 没有返回笔记本 ID');
    return { id, title, emoji: null, sourceCount: 0 };
  }

  async addSource(notebookId: string, source: NotebookLmSource): Promise<void> {
    await this.rpc(RPC_ADD_SOURCE, [[sourceSpec(source)], notebookId, requestContext()], `/notebook/${notebookId}`);
  }

  notebookUrl(notebookId: string): string {
    const url = new URL(`/notebook/${encodeURIComponent(notebookId)}`, NOTEBOOKLM_ORIGIN);
    if (this.account) url.searchParams.set('authuser', this.account);
    return url.href;
  }
}

/** Google accounts signed in to the browser; empty when they can't be read. */
export async function listGoogleAccounts(): Promise<GoogleAccount[]> {
  try {
    const text = await (await request(LIST_ACCOUNTS_URL)).text();
    let data: unknown;
    const literal = /postMessage\('((?:[^'\\]|\\.)*)'/.exec(text)?.[1];
    if (literal) {
      // A single-quoted JS string with \xHH escapes; JSON spells those \u00HH.
      const json = JSON.parse(`"${literal.replace(/\\x([0-9a-f]{2})/gi, '\\u00$1').replace(/\\'/g, "'")}"`) as string;
      data = JSON.parse(json);
    } else {
      data = JSON.parse(text);
    }
    const rows: unknown[] = Array.isArray(data) && Array.isArray(data[1]) ? data[1] : [];
    const accounts: GoogleAccount[] = [];
    for (const row of rows) {
      // Rows: [_, _, name, email, avatar, …]; YouTube channels and other profiles have no email.
      if (!Array.isArray(row) || typeof row[3] !== 'string' || !row[3].includes('@')) continue;
      if (accounts.some((a) => a.email === row[3])) continue;
      accounts.push({ email: row[3], name: typeof row[2] === 'string' && row[2] ? row[2] : null });
    }
    return accounts;
  } catch {
    return [];
  }
}
