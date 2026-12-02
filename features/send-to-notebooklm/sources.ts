import { browser, type Browser } from 'wxt/browser';
import { parseBilibiliUrl } from '@/features/video-summary/sites/bilibili';
import type { BilibiliText } from './bilibili';
import type { NotebookLmSource } from './client';
import type { NotebookLmSendMode } from './messages';

/** NotebookLM takes up to 1 MB of pasted text per source, and a Chinese character is 3 bytes in UTF-8. */
const MAX_TEXT_CHARS = 300_000;
const MAX_TITLE_CHARS = 200;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);

export interface PreparedSource {
  source: NotebookLmSource;
  /** Names the notebook when a new one is created for it. */
  title: string;
  /** What is being sent, e.g. 「YouTube 视频」. */
  label: string;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function webUrl(href: string | undefined): URL | null {
  try {
    const url = new URL(href ?? '');
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The video a YouTube link plays (watch, Shorts, live, embed and youtu.be links), or null. */
export function youtubeVideoId(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!YOUTUBE_HOSTS.has(url.hostname)) return null;
  const id =
    url.hostname === 'youtu.be'
      ? url.pathname.split('/')[1]
      : url.pathname === '/watch'
        ? url.searchParams.get('v')
        : /^\/(?:shorts|live|embed|v)\/([^/]+)/.exec(url.pathname)?.[1];
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

/** What sending a page in `page` mode adds; null for pages that can't be sent. */
export function pageSourceKind(href: string | undefined): 'youtube' | 'bilibili' | 'web' | null {
  const url = webUrl(href);
  if (!url) return null;
  if (youtubeVideoId(url.href)) return 'youtube';
  return parseBilibiliUrl(url) ? 'bilibili' : 'web';
}

/** YouTube videos go in as videos (NotebookLM reads their transcript), anything else as a web page it fetches. */
function linkSource(url: URL, title: string): PreparedSource {
  const videoId = youtubeVideoId(url.href);
  if (videoId) {
    return {
      // Without playlist, timestamp and tracking parameters.
      source: { kind: 'youtube', url: `https://www.youtube.com/watch?v=${videoId}` },
      title: clip(title.replace(/^\(\d+\)\s*/, '').replace(/\s+-\s+YouTube$/, '') || 'YouTube 视频', MAX_TITLE_CHARS),
      label: 'YouTube 视频',
    };
  }
  return { source: { kind: 'url', url: url.href }, title: clip(title || url.hostname, MAX_TITLE_CHARS), label: '网页' };
}

function textSource(title: string, text: string, label: string): PreparedSource {
  const body = text.trim();
  if (!body) throw new Error('没有读取到可以发送的文字');
  const clipped = body.length > MAX_TEXT_CHARS ? `${body.slice(0, MAX_TEXT_CHARS)}\n\n（内容过长，后面的部分没有发送）` : body;
  const name = clip(title.trim() || '网页正文', MAX_TITLE_CHARS);
  return { source: { kind: 'text', title: name, text: clipped }, title: name, label };
}

/** Runs in the page: its title and visible text, just the main article when the page marks one up. */
function readPageText(): { title: string; text: string } {
  const tidy = (text: string) =>
    text
      .replace(/[ \t\u00a0]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  const page = tidy(document.body?.innerText ?? '');
  let main = '';
  for (const el of document.querySelectorAll<HTMLElement>('article, main, [role="main"]')) {
    const text = tidy(el.innerText);
    if (text.length > main.length) main = text;
  }
  // Menus, sidebars and footers are noise next to a substantial article.
  return { title: document.title.trim(), text: main.length >= 500 || main.length >= page.length / 2 ? main : page };
}

async function readFromTab(inject: () => Promise<Browser.scripting.InjectionResult<unknown>[]>): Promise<unknown> {
  try {
    return (await inject())[0]?.result;
  } catch {
    throw new Error('浏览器不允许读取这个页面的内容');
  }
}

/** The tab's page: B站 videos as their subtitles; `text` mode sends what the page shows instead of its link. */
export async function prepareTabSource(tab: Browser.tabs.Tab, mode: NotebookLmSendMode): Promise<PreparedSource> {
  const url = webUrl(tab.url);
  if (tab.id == null || !url) throw new Error('这个页面不能发送，只支持 http / https 网页');
  const title = tab.title?.trim() || url.hostname;
  const target = { tabId: tab.id };

  if (mode === 'text') {
    const page = (await readFromTab(() => browser.scripting.executeScript({ target, func: readPageText }))) as
      | ReturnType<typeof readPageText>
      | undefined;
    if (!page?.text) throw new Error('没有读取到页面正文');
    return textSource(page.title || title, `来源：${url.href}\n\n${page.text}`, '页面正文');
  }
  if (parseBilibiliUrl(url)) {
    const video = (await readFromTab(() =>
      browser.scripting.executeScript({ target, files: ['/content-scripts/notebooklm-bilibili.js'] }),
    )) as BilibiliText | undefined;
    if (!video) throw new Error('没有读取到 B站 字幕，请刷新页面后重试');
    if (!video.ok) throw new Error(video.error);
    return textSource(video.title, video.text, 'B站视频字幕');
  }
  return linkSource(url, title);
}

async function youtubeTitle(videoId: string): Promise<string | null> {
  try {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const data = res.ok ? ((await res.json()) as { title?: unknown }) : null;
    return typeof data?.title === 'string' ? data.title : null;
  } catch {
    return null;
  }
}

/** A right-clicked link. `linkText` is only provided by Firefox. */
export async function prepareLinkSource(href: string | undefined, linkText?: string): Promise<PreparedSource> {
  const url = webUrl(href);
  if (!url) throw new Error('只能发送 http / https 链接');
  const videoId = youtubeVideoId(url.href);
  const title = linkText?.trim() || (videoId && (await youtubeTitle(videoId))) || `${url.hostname}${url.pathname.replace(/\/$/, '')}`;
  return linkSource(url, title);
}
