import { WebGPURenderer, NoToneMapping } from "three/webgpu";

/**
 * Phones, tablets and Safari draw with the WebGL2 backend. Their WebGPU
 * canvas is shown a frame later than the page it sits on, so tracked images
 * visibly trail the DOM while scrolling. WebGL2 is composited in step with
 * the page there; the TSL materials run unchanged on both backends.
 */
function prefersWebGL() {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  const touchFirst =
    window.matchMedia?.("(pointer: coarse)").matches ||
    navigator.maxTouchPoints > 1;
  const isSafari =
    /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS/.test(ua);
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  return touchFirst || isSafari || isIOS;
}

/**
 * Async R3F `gl` factory: WebGPURenderer with automatic WebGL2 fallback.
 * Requests the adapter's full 2D texture limit (default device limit is
 * 8192, while large DatoCMS assets can exceed it).
 * @param {object} props — Canvas/gl constructor props from R3F
 */
export async function createWebGpuRenderer(props) {
  const forceWebGL = prefersWebGL();
  let requiredLimits;
  if (!forceWebGL) {
    try {
      const adapter = await navigator.gpu?.requestAdapter?.({
        powerPreference: "high-performance",
      });
      if (adapter) {
        requiredLimits = {
          maxTextureDimension2D: adapter.limits.maxTextureDimension2D,
        };
      }
    } catch {
      // No WebGPU adapter: the renderer falls back to WebGL2
    }
  }

  const renderer = new WebGPURenderer({
    ...props,
    antialias: false,
    alpha: true,
    forceWebGL,
    powerPreference: "high-performance",
    requiredLimits,
  });
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  await renderer.init();
  return renderer;
}
