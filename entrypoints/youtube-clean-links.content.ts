import { youtubeCleanLinks } from '@/features/youtube-clean-links';
import { cleanLinksOnInteraction } from '@/features/youtube-clean-links/clean';
import { getFeatureEnabledMap, isFeatureEnabled, watchFeatureEnabled } from '@/utils/feature-settings';

/** Removes YouTube's tracking params (e.g. `pp`) from video links before they're copied or opened. */
export default defineContentScript({
  matches: ['*://www.youtube.com/*'],
  main(ctx) {
    const cleaner = cleanLinksOnInteraction(ctx);
    const sync = async () => {
      const enabled = isFeatureEnabled(youtubeCleanLinks, await getFeatureEnabledMap());
      if (ctx.isValid) cleaner.setActive(enabled);
    };
    void sync();
    ctx.onInvalidated(watchFeatureEnabled(() => void sync()));
  },
});
