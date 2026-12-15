// Writes a poster (first frame, JPEG) for every WordPress video the built site
// uses, to dist/posters/<uploads path>.jpg. NineGLImageElement derives the
// poster URL from the video URL, so no CMS field or extra query is needed:
//   /wp-uploads/2026/08/reel.mp4 → /posters/2026/08/reel.mp4.jpg
// The GL plane shows the poster until the video can play, instead of an
// empty gap while several MB of video download.
//
// Needs ffmpeg (preinstalled on GitHub's ubuntu runners). ffmpeg reads the
// videos straight from the live uploads over HTTP and only fetches the bytes
// it needs for one frame. A poster that fails is skipped; the site then
// behaves as before for that video.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

const graphql =
  process.env.PUBLIC_WP_GRAPHQL_URL_FLYWHEEL ||
  process.env.PUBLIC_WP_GRAPHQL_URL ||
  "https://www.trichis.nl/wp/graphql";
const uploadsBase =
  process.env.WP_UPLOADS_URL ||
  graphql.replace(/\/graphql\/?$/, "") + "/wp-content/uploads";

const VIDEO = /(?:\/wp-content\/uploads|\/wp-uploads)\/([^"'&\s\\<>?]+?\.(?:mp4|mov|m4v|webm))/gi;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith(".html")) out.push(full);
  }
  return out;
}

async function hasFfmpeg() {
  try {
    await run("ffmpeg", ["-version"]);
    return true;
  } catch {
    return false;
  }
}

// Posters from the previous deploy (the workflow checks out the `deploy`
// branch before building). Reusing them means a normal build does not touch
// the videos on the server at all; only new videos are read.
const cacheDir = process.env.POSTERS_CACHE_DIR;

async function poster(rel) {
  const out = join(dist, "posters", `${rel}.jpg`);
  if (existsSync(out)) return "exists";
  mkdirSync(dirname(out), { recursive: true });
  const cached = cacheDir && join(cacheDir, `${rel}.jpg`);
  if (cached && existsSync(cached) && statSync(cached).size > 0) {
    copyFileSync(cached, out);
    return "reused";
  }
  const src = `${uploadsBase}/${rel.split("/").map(encodeURIComponent).join("/")}`;
  for (const at of ["0.5", "0"]) {
    try {
      await run(
        "ffmpeg",
        ["-v", "error", "-y", "-ss", at, "-i", src, "-frames:v", "1",
         "-vf", "scale='min(1600,iw)':-2", "-q:v", "4", out],
        { timeout: 60_000 },
      );
      if (existsSync(out) && statSync(out).size > 0) return "ok";
    } catch {
      // try the next position
    }
  }
  return "failed";
}

if (!existsSync(dist)) {
  console.warn("[posters] no dist/, skipped");
  process.exit(0);
}
if (!(await hasFfmpeg())) {
  console.warn("[posters] ffmpeg not found, skipped (videos load without poster)");
  process.exit(0);
}

const videos = new Set();
for (const file of walk(dist)) {
  const html = readFileSync(file, "utf8");
  for (const m of html.matchAll(VIDEO)) videos.add(decodeURIComponent(m[1]));
}

const list = [...videos];
const results = { ok: 0, reused: 0, exists: 0, failed: 0 };
const queue = [...list];
await Promise.all(
  Array.from({ length: 2 }, async () => {
    while (queue.length) {
      const rel = queue.shift();
      const r = await poster(rel);
      results[r]++;
      if (r === "failed") console.warn(`[posters] could not read ${rel}`);
    }
  }),
);
console.log(
  `[posters] ${list.length} videos: ${results.reused} reused, ${results.ok} new, ${results.exists} existing, ${results.failed} failed`,
);
