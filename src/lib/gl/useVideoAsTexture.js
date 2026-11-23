import { useEffect, useState } from "react";
import { VideoTexture, CanvasTexture, SRGBColorSpace } from "three/webgpu";
import { playVideo, pauseVideo } from "@/lib/playVideo";

const MAX_CANVAS_SIZE = 2048;

const isSafari =
  typeof navigator !== "undefined" &&
  /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);

/**
 * Safari uploads the coded frame of non-square-pixel (anamorphic) videos into
 * a texture sized to the display dimensions, cropping and skewing it.
 * drawImage applies the pixel aspect ratio, so frames go through a 2D canvas.
 */
function createCanvasVideoTexture(video) {
  const fit = Math.min(1, MAX_CANVAS_SIZE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(video.videoWidth * fit));
  canvas.height = Math.max(1, Math.round(video.videoHeight * fit));
  const ctx = canvas.getContext("2d");
  const texture = new CanvasTexture(canvas);
  texture.userData.video = video;

  let handle = 0;
  let stopped = false;
  const draw = () => {
    if (stopped) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    texture.needsUpdate = true;
    handle = video.requestVideoFrameCallback(draw);
  };
  draw();

  texture.userData.stop = () => {
    stopped = true;
    video.cancelVideoFrameCallback(handle);
  };
  return texture;
}

export function getTextureVideo(texture) {
  return texture?.userData?.video || texture?.source?.data || texture?.image;
}

/** Share the DOM video with GL, including its loading and playback state. */
export function useVideoAsTexture(videoRef, src) {
  const [texture, setTexture] = useState(null);

  useEffect(() => {
    const video = videoRef?.current;
    if (!video) return;
    let nextTexture;
    setTexture(null);

    const ready = () => {
      if (nextTexture || video.readyState < 2) return;
      nextTexture =
        isSafari && video.requestVideoFrameCallback
          ? createCanvasVideoTexture(video)
          : new VideoTexture(video);
      nextTexture.colorSpace = SRGBColorSpace;
      setTexture(nextTexture);
    };
    // iOS ignores preload and buffers no frame until playback starts, so a
    // play() issued before metadata may be dropped; ask again once it lands.
    const retry = () => {
      if (!nextTexture && video.paused) playVideo(video);
    };

    video.addEventListener("loadedmetadata", retry);
    video.addEventListener("loadeddata", ready);
    video.addEventListener("canplay", ready);
    video.addEventListener("playing", ready);
    video.preload = "auto";
    // Astro's parsed documents can contain a video in a failed/empty state.
    if (video.error || !video.currentSrc) video.load();
    playVideo(video);
    ready();

    return () => {
      video.removeEventListener("loadedmetadata", retry);
      video.removeEventListener("loadeddata", ready);
      video.removeEventListener("canplay", ready);
      video.removeEventListener("playing", ready);
      pauseVideo(video);
      nextTexture?.userData.stop?.();
      nextTexture?.dispose();
    };
  }, [videoRef, src]);

  return texture;
}
