import { useEffect, useState } from "react";
import { useThree } from "@react-three/fiber";
import { Texture, SRGBColorSpace } from "three/webgpu";

const MAX_TEXTURE_DIMENSION = 4096;

/**
 * Upload intrinsic pixels, independently of the hidden DOM tracker's layout.
 *
 * The tracker <img> can switch to a larger srcset candidate after layout (see
 * useCoverSizes in NineGLImageElement), which fires another `load`. Every load
 * therefore produces a fresh texture; the previous one is released once the
 * new one has been handed out.
 */
export function useImageAsTexture(imgRef, src) {
  const gl = useThree((s) => s.gl);
  const [texture, setTexture] = useState(null);

  useEffect(() => {
    const el = imgRef?.current;
    if (!el) return;

    let cancelled = false;
    let current = null; // { tex, bitmap }
    let lastSource = "";
    setTexture(null);

    const release = (entry) => {
      if (!entry) return;
      // Let the material switch to the new texture before freeing this one.
      requestAnimationFrame(() => {
        entry.tex.dispose();
        entry.bitmap?.close?.();
      });
    };

    const commit = async () => {
      if (cancelled) return;
      const w = el.naturalWidth;
      const h = el.naturalHeight;
      if (!w || !h) return;
      const source = el.currentSrc || el.src;
      if (source === lastSource) return;
      lastSource = source;

      const ratio = Math.min(1, MAX_TEXTURE_DIMENSION / Math.max(w, h));
      const width = Math.max(1, Math.round(w * ratio));
      const height = Math.max(1, Math.round(h * ratio));

      const tex = new Texture();
      tex.colorSpace = SRGBColorSpace;
      tex.flipY = true;
      let bitmap = null;

      // Three's WebGPU backend allocates from image.width/height and copies
      // that rectangle from the source. Passing the styled tracker uploads
      // only a corner of the photo. Use a bitmap for EVERY image, not just
      // oversized assets, so upload dimensions always describe real pixels.
      try {
        bitmap = await createImageBitmap(el, {
          resizeWidth: width,
          resizeHeight: height,
          resizeQuality: "high",
        });
        if (cancelled) {
          bitmap.close();
          return;
        }
        tex.image = bitmap;
      } catch {
        if (cancelled) return;
        // Preserve intrinsic sizing even when ImageBitmap is unavailable.
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return;
        context.drawImage(el, 0, 0, width, height);
        tex.image = canvas;
      }
      tex.needsUpdate = true;
      gl.initTexture?.(tex);

      const previous = current;
      current = { tex, bitmap };
      setTexture(tex);
      release(previous);
    };

    el.addEventListener("load", commit);
    if (el.complete && el.naturalWidth > 0) commit();

    return () => {
      cancelled = true;
      el.removeEventListener("load", commit);
      if (current) {
        current.tex.dispose();
        current.bitmap?.close?.();
      }
    };
  }, [imgRef, src, gl]);

  return texture;
}
