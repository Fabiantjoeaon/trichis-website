import { useEffect, useRef, useState } from "react";
import { useThree } from "@react-three/fiber";
import { Texture, SRGBColorSpace } from "three/webgpu";

const MAX_TEXTURE_DIMENSION = 4096;

/**
 * Texture from an image URL, loaded with its own unstyled Image().
 *
 * The URL is picked in JS for the pixels the GL plane needs (see
 * NineGLImageElement), so the texture no longer depends on what the browser
 * chose for the hidden tracker <img> (srcset/sizes, lazy loading of a hidden
 * element, iOS reading a styled element at its CSS size). When the URL changes
 * to a sharper file the previous texture stays on screen until the new one is
 * decoded, so the plane never blanks out.
 */
export function useUrlTexture(url) {
  const gl = useThree((s) => s.gl);
  const [texture, setTexture] = useState(null);
  const current = useRef(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.src = url;

    img
      .decode()
      .then(async () => {
        if (cancelled) return;
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (!w || !h) return;
        const ratio = Math.min(1, MAX_TEXTURE_DIMENSION / Math.max(w, h));
        const width = Math.max(1, Math.round(w * ratio));
        const height = Math.max(1, Math.round(h * ratio));

        let source = img;
        let bitmap = null;
        try {
          bitmap =
            ratio < 1
              ? await createImageBitmap(img, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" })
              : await createImageBitmap(img);
          source = bitmap;
        } catch {
          if (ratio < 1) {
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            canvas.getContext("2d")?.drawImage(img, 0, 0, width, height);
            source = canvas;
          }
        }
        if (cancelled) {
          bitmap?.close?.();
          return;
        }

        const tex = new Texture();
        tex.colorSpace = SRGBColorSpace;
        tex.flipY = true;
        tex.image = source;
        tex.needsUpdate = true;
        gl.initTexture?.(tex);

        const previous = current.current;
        current.current = { tex, bitmap };
        setTexture(tex);
        if (previous) {
          // Let the material switch over before freeing the old pixels.
          requestAnimationFrame(() => {
            previous.tex.dispose();
            previous.bitmap?.close?.();
          });
        }
      })
      .catch(() => {
        // Keep whatever is showing; the tracker's error handler releases loaders.
      });

    return () => {
      cancelled = true;
    };
  }, [url, gl]);

  useEffect(
    () => () => {
      current.current?.tex.dispose();
      current.current?.bitmap?.close?.();
      current.current = null;
    },
    [],
  );

  return texture;
}
