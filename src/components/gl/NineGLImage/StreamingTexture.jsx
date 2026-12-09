import { useVideoTexture } from "@react-three/drei";

// Retain the existing HLS adapter for CMS streaming sources. Ordinary video
// files share their DOM tracker instead of downloading into a second video.
export default function WithStreamingTexture({ src, children }) {
  const texture = useVideoTexture(src, { crossOrigin: "anonymous", unsuspend: "canplay" });
  return children(texture);
}
