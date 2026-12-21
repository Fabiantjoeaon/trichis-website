// Vimeo / YouTube links (set per video in the media library) → embeddable
// player URLs that start playing straight away.

export function embedUrl(link) {
  let url;
  try {
    url = new URL(String(link || "").trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.)/, "");
  const parts = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be" || host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
    let id = null;
    if (host === "youtu.be") id = parts[0];
    else if (url.searchParams.get("v")) id = url.searchParams.get("v");
    else if (["embed", "shorts", "live", "v"].includes(parts[0])) id = parts[1];
    if (!id || !/^[\w-]{6,}$/.test(id)) return null;
    const params = new URLSearchParams({ autoplay: "1", rel: "0", playsinline: "1", modestbranding: "1" });
    const start = url.searchParams.get("t") || url.searchParams.get("start");
    if (start) params.set("start", String(parseInt(start, 10) || 0));
    return `https://www.youtube-nocookie.com/embed/${id}?${params}`;
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const idIndex = parts.findIndex((p) => /^\d+$/.test(p));
    if (idIndex < 0) return null;
    const id = parts[idIndex];
    // Unlisted videos carry a hash: vimeo.com/ID/HASH or ?h=HASH
    const hash = url.searchParams.get("h") || (parts[idIndex + 1] && /^[a-f0-9]+$/i.test(parts[idIndex + 1]) ? parts[idIndex + 1] : null);
    const params = new URLSearchParams({ autoplay: "1", dnt: "1", title: "0", byline: "0", portrait: "0" });
    if (hash) params.set("h", hash);
    return `https://player.vimeo.com/video/${id}?${params}`;
  }

  return null;
}
