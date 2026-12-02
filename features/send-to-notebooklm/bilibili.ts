import { compactTranscript, formatTimestamp, transcriptToText } from '@/features/video-summary/prompt';
import { loadBilibiliVideo, parseBilibiliUrl } from '@/features/video-summary/sites/bilibili';

export type BilibiliText = { ok: true; title: string; text: string } | { ok: false; error: string };

/**
 * The B站 video on this page as text: its details and timestamped subtitles. Runs in the page (see
 * `notebooklm-bilibili.content.ts`) because B站 only returns subtitles with the user's login cookies.
 */
export async function readBilibiliText(): Promise<BilibiliText> {
  try {
    const ref = parseBilibiliUrl(new URL(location.href));
    if (!ref) return { ok: false, error: '当前页面不是 B站 视频' };
    const video = await loadBilibiliVideo(ref);
    const trackId = video.defaultTrackId;
    if (!trackId) {
      return { ok: false, error: video.missingReason === 'login' ? '登录 B站 后才能读取字幕' : '这个视频没有字幕，暂时无法发送' };
    }
    const lines = compactTranscript(await video.fetchTrack(trackId));
    if (!lines.length) return { ok: false, error: '这个视频的字幕是空的' };

    const { meta } = video;
    const track = video.tracks.find((t) => t.id === trackId);
    const link = `https://www.bilibili.com/video/${ref.id}${ref.page > 1 ? `?p=${ref.page}` : ''}`;
    const parts = [
      [
        `标题：${meta.title}`,
        meta.author && `UP主：${meta.author}`,
        `链接：${link}`,
        meta.duration && `时长：${formatTimestamp(meta.duration)}`,
      ]
        .filter(Boolean)
        .join('\n'),
    ];
    if (meta.description?.trim()) parts.push(`简介：\n${meta.description.trim()}`);
    if (meta.chapters?.length) parts.push(`章节：\n${meta.chapters.map((c) => `[${formatTimestamp(c.start)}] ${c.title}`).join('\n')}`);
    parts.push(`字幕${track ? `（${track.label}）` : ''}：\n${transcriptToText(lines)}`);
    return { ok: true, title: meta.title || document.title, text: parts.join('\n\n') };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
