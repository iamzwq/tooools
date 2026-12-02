import { youtubeCleanLinks } from '@/features/youtube-clean-links';
import { cleanLinksOnInteraction } from '@/features/youtube-clean-links/clean';
import { youtubeHoverPreview } from '@/features/youtube-hover-preview';
import { blockHoverPreview } from '@/features/youtube-hover-preview/block';
import { getFeatureEnabledMap, isFeatureEnabled, watchFeatureEnabled } from '@/utils/feature-settings';

/** All YouTube page tweaks in one script, so the page loads the runtime and settings once. */
export default defineContentScript({
  matches: ['*://www.youtube.com/*'],
  // The hover blocker's listeners must be registered before YouTube's own.
  runAt: 'document_start',
  main(ctx) {
    const modules = [
      { feature: youtubeHoverPreview, controller: blockHoverPreview(ctx) },
      { feature: youtubeCleanLinks, controller: cleanLinksOnInteraction(ctx) },
    ];
    const sync = async () => {
      const map = await getFeatureEnabledMap();
      if (!ctx.isValid) return;
      for (const { feature, controller } of modules) controller.setActive(isFeatureEnabled(feature, map));
    };
    void sync();
    ctx.onInvalidated(watchFeatureEnabled(() => void sync()));
  },
});
