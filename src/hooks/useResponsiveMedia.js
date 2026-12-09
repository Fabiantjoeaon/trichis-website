import { useGlobalStore } from "@/stores/global";

export function pickMedia(media, isMobileLayout) {
  return (isMobileLayout && media?.mobile?.url && media.mobile) || media;
}

/**
 * With `waitForViewport`, media that has a phone variant resolves to null
 * until the viewport is measured, so server HTML can't start an eager
 * download of the desktop file on a phone.
 */
export default function useResponsiveMedia(media, { waitForViewport = false } = {}) {
  const isMobileLayout = useGlobalStore((s) => s.isMobileLayout);
  const measured = useGlobalStore((s) => s.windowSize.width > 0);
  if (waitForViewport && media?.mobile?.url && !measured) return null;
  return pickMedia(media, isMobileLayout);
}
