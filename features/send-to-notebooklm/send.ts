import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';
import { getFeatureEnabledMap } from '@/utils/feature-settings';
import { onMessage } from '@/utils/messaging';
import { notify } from '@/utils/notify';
import { NotebookLmAuthError, NotebookLmClient, NotebookLmError, notebookLmHomeUrl, RpcStatus } from './client';
import { NOTEBOOKLM_FEATURE_ID, NOTEBOOKLM_SEND, type NotebookLmSendRequest, type NotebookLmSendResult } from './messages';
import { getNotebookLmSettings } from './settings';
import { prepareTabSource, type PreparedSource } from './sources';

const MAX_NOTIFICATION_LINKS = 20;

/** Notification id → page its click opens; in session storage so it outlives the service worker. */
const notificationLinksItem = storage.defineItem<Record<string, string>>('session:notebookLmNotificationLinks', {
  fallback: {},
});

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

function explainAddError(err: unknown, notebook: string): unknown {
  if (!(err instanceof NotebookLmError) || err instanceof NotebookLmAuthError) return err;
  switch (err.status) {
    case RpcStatus.NotFound:
      return new Error(`找不到笔记本「${notebook}」，它可能已被删除，请在扩展弹窗里重新选择`);
    case RpcStatus.PermissionDenied:
      return new Error(`没有权限向「${notebook}」添加来源`);
    case RpcStatus.InvalidArgument:
      return new Error(`「${notebook}」没有接受这个来源，可能已达到来源数量上限，或内容无法导入`);
    default:
      return err;
  }
}

/** Adds the source to the chosen notebook, or to a new one named after it. */
async function deliver(prepare: () => Promise<PreparedSource>): Promise<NotebookLmSendResult> {
  const settings = await getNotebookLmSettings();
  const client = new NotebookLmClient(settings.account);
  try {
    const prepared = await prepare();
    let notebook = settings.target;
    if (!notebook) {
      try {
        notebook = await client.createNotebook(prepared.title);
      } catch (err) {
        throw err instanceof NotebookLmError && err.status === RpcStatus.InvalidArgument
          ? new Error('无法新建笔记本，可能已达到 NotebookLM 的笔记本数量上限')
          : err;
      }
    }
    try {
      await client.addSource(notebook.id, prepared.source);
    } catch (err) {
      throw explainAddError(err, notebook.title);
    }
    const notebookUrl = client.notebookUrl(notebook.id);
    if (settings.openAfterSend) await browser.tabs.create({ url: notebookUrl });
    const where = settings.target ? `「${notebook.title}」` : `新笔记本「${notebook.title}」`;
    return { ok: true, message: `${prepared.label}已添加到${where}`, notebookUrl };
  } catch (err) {
    console.error('[send-to-notebooklm]', err);
    return {
      ok: false,
      error: errorMessage(err),
      loginUrl: err instanceof NotebookLmAuthError ? notebookLmHomeUrl(settings.account) : undefined,
    };
  }
}

async function linkNotification(id: string, url: string): Promise<void> {
  const links = Object.entries(await notificationLinksItem.getValue()).slice(1 - MAX_NOTIFICATION_LINKS);
  await notificationLinksItem.setValue(Object.fromEntries([...links, [id, url]]));
}

/** Sends with notifications for progress and the result (right-click menu, popup). */
export async function sendWithNotification(prepare: () => Promise<PreparedSource>): Promise<void> {
  const id = await notify('发送到 NotebookLM', '正在发送…');
  const result = await deliver(prepare);
  if (result.ok) {
    await notify('已发送到 NotebookLM', `${result.message}，点击打开笔记本`, id);
    await linkNotification(id, result.notebookUrl);
    return;
  }
  await notify('发送到 NotebookLM 失败', result.error, id);
  if (result.loginUrl) await browser.tabs.create({ url: result.loginUrl });
}

export function setupNotebookLmBackground() {
  onMessage<NotebookLmSendRequest, NotebookLmSendResult | true>(NOTEBOOKLM_SEND, async (message, sender) => {
    if ((await getFeatureEnabledMap())[NOTEBOOKLM_FEATURE_ID] === false) {
      return { ok: false, error: '「发到 NotebookLM」已在扩展中关闭' };
    }
    const tabId = message.tabId ?? sender.tab?.id;
    if (tabId == null) return { ok: false, error: '找不到要发送的页面' };
    const prepare = async () => prepareTabSource(await browser.tabs.get(tabId), message.mode);
    if (message.wait) return deliver(prepare);
    // The popup closes right away; the notification reports the result.
    void sendWithNotification(prepare);
    return true;
  });

  browser.notifications.onClicked.addListener(async (id) => {
    const links = await notificationLinksItem.getValue();
    const url = links[id];
    if (!url) return;
    delete links[id];
    await notificationLinksItem.setValue(links);
    await browser.notifications.clear(id);
    await browser.tabs.create({ url });
  });
}
