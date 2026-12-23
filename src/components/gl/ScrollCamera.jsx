import { useLayoutEffect, useState } from "react";
import { useThree } from "@react-three/fiber";
import { PerspectiveCamera } from "three/webgpu";
import { useCanvasStore } from "@/lib/gl/canvasStore";
import { markGlActivity } from "@/lib/gl/render-demand";

const DEFAULT_FOV = 50;

/**
 * Perspective camera sized so 1 world unit ≈ 1 CSS pixel × scaleMultiplier
 * (scroll-rig PerspectiveCamera pattern).
 *
 * One camera object for the lifetime of the canvas, updated in place. It used
 * to be a JSX <perspectiveCamera args={…}>: R3F builds a NEW camera when args
 * change, so after any change of the canvas height (iOS settling its toolbars
 * on a first load, rotating, resizing a window) the renderer kept drawing with
 * the old one, and every GL image was squeezed towards the middle of the
 * screen until a reload.
 */
export default function ScrollCamera({ margin = 0, fov = DEFAULT_FOV }) {
  const set = useThree((s) => s.set);
  const get = useThree((s) => s.get);
  const size = useThree((s) => s.size);
  const scaleMultiplier = useCanvasStore((s) => s.scaleMultiplier);
  const pageReflow = useCanvasStore((s) => s.pageReflow);
  const [camera] = useState(() => {
    const cam = new PerspectiveCamera(fov, 1, 0.1, 1000);
    cam.manual = true; // R3F must not set its own aspect on resize
    return cam;
  });

  useLayoutEffect(() => {
    const previous = get().camera;
    set({ camera });
    return () => set({ camera: previous });
  }, [camera, set, get]);

  useLayoutEffect(() => {
    const height = Math.max((size.height + margin * 2) * scaleMultiplier, 1);
    const width = Math.max((size.width + margin * 2) * scaleMultiplier, 1);
    const distance = height / (Math.tan(((fov / 2) * Math.PI) / 180) * 2);
    camera.fov = fov;
    camera.aspect = width / height;
    camera.near = 0.1;
    camera.far = distance * 2;
    camera.position.set(0, 0, distance);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    markGlActivity();
  }, [camera, size, scaleMultiplier, pageReflow, margin, fov]);

  return <primitive object={camera} />;
}
