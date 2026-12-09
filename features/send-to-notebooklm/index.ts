import type { Browser } from 'wxt/browser';
import type { Feature } from '@/features/types';
import { NOTEBOOKLM_FEATURE_ID, NOTEBOOKLM_SEND_COMMAND, type NotebookLmSendMode } from './messages';
import { sendWithNotification, setupNotebookLmBackground } from './send';
import { prepareLinkSource, prepareTabSource } from './sources';

function sendTabSource(tab: Browser.tabs.Tab | undefined, mode: NotebookLmSendMode) {
  return sendWithNotification(async () => {
    if (!tab) throw new Error('找不到当前标签页');
    return prepareTabSource(tab, mode);
  });
}

function sendTab(mode: NotebookLmSendMode) {
  return (_info: Browser.contextMenus.OnClickData, tab?: Browser.tabs.Tab) => sendTabSource(tab, mode);
}

export const sendToNotebookLm: Feature = {
  id: NOTEBOOKLM_FEATURE_ID,
  name: '发到 NotebookLM',
  description:
    '把正在浏览的网页、YouTube 视频或 B站视频字幕添加为 NotebookLM 笔记本的来源（使用浏览器中已登录的 Google 账号），可通过右键菜单、快捷键、小T 或弹窗按钮发送',
  contextMenus: [
    { id: 'page', title: '发送此页面到 NotebookLM', contexts: ['page'], onClick: sendTab('page') },
    { id: 'page-text', title: '发送页面正文到 NotebookLM', contexts: ['page'], onClick: sendTab('text') },
    {
      id: 'link',
      title: '发送此链接到 NotebookLM',
      contexts: ['link'],
      onClick: (info) => sendWithNotification(() => prepareLinkSource(info.linkUrl, (info as { linkText?: string }).linkText)),
    },
  ],
  commands: [
    {
      name: NOTEBOOKLM_SEND_COMMAND,
      onCommand: (tab) => sendTabSource(tab, 'page'),
    },
  ],
  setupBackground: setupNotebookLmBackground,
};
