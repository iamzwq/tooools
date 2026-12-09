import { useEffect, useId, useRef, useState } from 'react';
import { FileText, Loader2, RefreshCw, Send } from 'lucide-react';
import { browser } from 'wxt/browser';
import { ShortcutRow } from '@/components/ShortcutRow';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { notify } from '@/utils/notify';
import {
  listGoogleAccounts,
  NotebookLmAuthError,
  NotebookLmClient,
  notebookLmHomeUrl,
  type GoogleAccount,
  type NotebookLmNotebook,
} from './client';
import { NOTEBOOKLM_SEND, NOTEBOOKLM_SEND_COMMAND, type NotebookLmSendMode, type NotebookLmSendRequest } from './messages';
import { getNotebookLmSettings, updateNotebookLmSettings, type NotebookLmSettings } from './settings';
import { pageSourceKind } from './sources';

const SELECT =
  'h-7 min-w-0 max-w-40 truncate rounded-md border bg-background px-1.5 text-xs outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50';

const SEND_TITLES = {
  youtube: '把这个 YouTube 视频发送到 NotebookLM',
  bilibili: '把这个视频的字幕发送到 NotebookLM',
  web: '把当前网页发送到 NotebookLM',
} as const;

type ListState =
  | { kind: 'loading' }
  | { kind: 'ok'; notebooks: NotebookLmNotebook[] }
  | { kind: 'error'; message: string; login: boolean };

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const kind = pageSourceKind(tab?.url);
  return tab?.id != null && kind ? { id: tab.id, kind } : null;
}

/** The background sends it and reports with a notification, so the popup can close right away. */
async function sendTab(tabId: number, mode: NotebookLmSendMode) {
  try {
    await browser.runtime.sendMessage({ type: NOTEBOOKLM_SEND, tabId, mode } satisfies NotebookLmSendRequest);
    window.close();
  } catch (err) {
    await notify('发送到 NotebookLM', errorMessage(err));
  }
}

/** Row button: send the current tab. */
export function NotebookLmAction() {
  const [tab, setTab] = useState<Awaited<ReturnType<typeof activeTab>>>(null);

  useEffect(() => {
    void activeTab().then(setTab);
  }, []);

  const title = tab ? SEND_TITLES[tab.kind] : '在网页上可用';
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      className="size-7"
      disabled={!tab}
      onClick={() => tab && void sendTab(tab.id, 'page')}
      title={title}
      aria-label={title}
    >
      <Send />
    </Button>
  );
}

export default function NotebookLmOptions() {
  const accountId = useId();
  const targetId = useId();
  const openId = useId();
  const [settings, setSettings] = useState<NotebookLmSettings | null>(null);
  const [accounts, setAccounts] = useState<GoogleAccount[]>([]);
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [tabId, setTabId] = useState<number | null>(null);
  const loadId = useRef(0);

  async function update(patch: Partial<NotebookLmSettings>) {
    setSettings((prev) => prev && { ...prev, ...patch });
    await updateNotebookLmSettings(patch);
  }

  async function load(account: string | null) {
    const id = ++loadId.current;
    setList({ kind: 'loading' });
    try {
      const notebooks = await new NotebookLmClient(account).listNotebooks();
      if (id !== loadId.current) return;
      setList({ kind: 'ok', notebooks });
      // Keep the chosen notebook's name current after it's renamed in NotebookLM.
      const { target } = await getNotebookLmSettings();
      const renamed = target && notebooks.find((nb) => nb.id === target.id && nb.title !== target.title);
      if (renamed) await update({ target: { id: renamed.id, title: renamed.title } });
    } catch (err) {
      if (id === loadId.current) setList({ kind: 'error', message: errorMessage(err), login: err instanceof NotebookLmAuthError });
    }
  }

  useEffect(() => {
    void getNotebookLmSettings().then((s) => {
      setSettings(s);
      void load(s.account);
    });
    void listGoogleAccounts().then(setAccounts);
    void activeTab().then((tab) => setTabId(tab?.id ?? null));
  }, []);

  if (!settings) return null;

  const loading = list.kind === 'loading';
  const notebooks = list.kind === 'ok' ? list.notebooks : [];
  const { target } = settings;
  const targetListed = !!target && notebooks.some((nb) => nb.id === target.id);
  const account = settings.account ?? accounts[0]?.email ?? '';

  const chooseAccount = (email: string) => {
    // Notebooks belong to an account.
    void update({ account: email, target: null });
    void load(email);
  };
  const chooseTarget = (id: string) => {
    const notebook = notebooks.find((nb) => nb.id === id);
    void update({ target: notebook ? { id: notebook.id, title: notebook.title } : null });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              list.kind === 'ok' ? 'bg-emerald-500' : loading ? 'bg-neutral-400' : 'bg-rose-500',
            )}
          />
          <span
            className={cn('truncate', list.kind === 'error' && !list.login ? 'text-destructive' : 'text-muted-foreground')}
            title={list.kind === 'error' ? list.message : undefined}
          >
            {loading && '正在连接 NotebookLM…'}
            {list.kind === 'ok' && (notebooks.length ? `已登录 · ${notebooks.length} 个笔记本` : '已登录 · 还没有笔记本')}
            {list.kind === 'error' &&
              (list.login ? (
                <a className="text-foreground underline underline-offset-2" href={notebookLmHomeUrl(settings.account)} target="_blank" rel="noreferrer">
                  未登录 NotebookLM，去登录
                </a>
              ) : (
                list.message
              ))}
          </span>
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => void load(settings.account)}
          disabled={loading}
          title="刷新笔记本列表"
          aria-label="刷新笔记本列表"
        >
          {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
        </Button>
      </div>

      {accounts.length > 1 && (
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={accountId} className="shrink-0 text-xs font-normal text-muted-foreground">
            Google 账号
          </Label>
          <select id={accountId} className={SELECT} value={account} onChange={(e) => chooseAccount(e.target.value)} title={account}>
            {!accounts.some((a) => a.email === account) && <option value={account}>{account}</option>}
            {accounts.map((a) => (
              <option key={a.email} value={a.email}>
                {a.email}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={targetId} className="shrink-0 text-xs font-normal text-muted-foreground">
          添加到
        </Label>
        <select
          id={targetId}
          className={SELECT}
          value={target?.id ?? ''}
          onChange={(e) => chooseTarget(e.target.value)}
          title={target ? target.title : '每次发送都新建一个笔记本，以页面标题命名'}
        >
          <option value="">每次新建笔记本</option>
          {target && !targetListed && (
            <option value={target.id}>
              {target.title}
              {list.kind === 'ok' ? '（找不到了）' : ''}
            </option>
          )}
          {notebooks.map((nb) => (
            <option key={nb.id} value={nb.id}>
              {nb.emoji ? `${nb.emoji} ${nb.title}` : nb.title}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={openId} className="text-xs font-normal text-muted-foreground">
          发送后打开笔记本
        </Label>
        <Switch id={openId} size="sm" checked={settings.openAfterSend} onCheckedChange={(checked) => void update({ openAfterSend: checked })} />
      </div>

      {tabId != null && (
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-muted-foreground" title="NotebookLM 读取不到需要登录、内网或动态加载的网页，可以改为发送页面上显示的文字">
            网页需要登录才能看？
          </span>
          <Button size="xs" variant="outline" className="shrink-0" onClick={() => void sendTab(tabId, 'text')}>
            <FileText />
            发送页面正文
          </Button>
        </div>
      )}

      <ShortcutRow command={NOTEBOOKLM_SEND_COMMAND} />
    </div>
  );
}
