import type { Feature } from './types';
import { assistant } from './assistant';
import { cssInspector } from './css-inspector';
import { elementEraser } from './element-eraser';
import { exportImageFeature } from './export-image';
import { layoutXray } from './layout-xray';
import { saveImageTo123Pan } from './save-image-to-123pan';
import { sendToNotebookLm } from './send-to-notebooklm';
import { videoSummary } from './video-summary';
import { youtubeCleanLinks } from './youtube-clean-links';
import { youtubeHoverPreview } from './youtube-hover-preview';

/** Register new features here. */
export const features: Feature[] = [
  assistant,
  videoSummary,
  sendToNotebookLm,
  youtubeHoverPreview,
  youtubeCleanLinks,
  exportImageFeature,
  saveImageTo123Pan,
  cssInspector,
  layoutXray,
  elementEraser,
];
