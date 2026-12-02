import { readBilibiliText } from '@/features/send-to-notebooklm/bilibili';

/**
 * Injected by the background to send a B站 video to NotebookLM; `main`'s result (its text, or why it
 * can't be read) is what `scripting.executeScript` returns.
 */
export default defineContentScript({
  matches: ['*://www.bilibili.com/*'],
  registration: 'runtime',
  main: () => readBilibiliText(),
});
