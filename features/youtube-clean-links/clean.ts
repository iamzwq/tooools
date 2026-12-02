import type { ContentScriptContext } from 'wxt/utils/content-script-context';

/** Recommendation/tracking params YouTube appends to feed and search links; playback doesn't need them. */
const TRACKING_PARAMS = ['pp'];

// Fired before the browser reads a link's href: copy/open from the context menu, middle-click, drag, keyboard focus.
const EVENTS = ['mouseover', 'pointerdown', 'contextmenu', 'dragstart', 'focusin'] as const;

export function cleanYoutubeUrl(href: string, base = location.href): string | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null;
  let changed = false;
  for (const name of TRACKING_PARAMS) {
    if (url.searchParams.has(name)) {
      url.searchParams.delete(name);
      changed = true;
    }
  }
  return changed ? url.toString() : null;
}

/**
 * Strips tracking params from a link's href right before the user can copy or open it. YouTube's own
 * in-page navigation uses its internal data, not the href, so rewriting it doesn't change click behavior.
 */
export function cleanLinksOnInteraction(ctx: ContentScriptContext) {
  let active = false;

  const onEvent = (event: Event) => {
    if (!active) return;
    for (const node of event.composedPath()) {
      if (node instanceof HTMLAnchorElement && node.hasAttribute('href')) {
        const cleaned = cleanYoutubeUrl(node.getAttribute('href')!);
        if (cleaned) node.href = cleaned;
        return;
      }
    }
  };

  for (const type of EVENTS) ctx.addEventListener(window, type, onEvent, { capture: true, passive: true });

  return {
    setActive(next: boolean) {
      active = next;
    },
  };
}
