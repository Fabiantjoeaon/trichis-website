import {
  forwardRef,
  lazy,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  MeshBasicNodeMaterial,
  Vector2,
  Vector3,
  PlaneGeometry,
  Texture,
  SRGBColorSpace,
} from "three/webgpu";
import {
  uv,
  uniform,
  vec2,
  vec4,
  float,
  mix,
  texture as tslTexture,
  Fn,
} from "three/tsl";
import {
  scaleUV,
  translateUV,
  roundedBorder,
  greyscale,
  mapRange,
} from "@/lib/gl/shaderChunks";
import { useUrlTexture } from "@/lib/gl/useUrlTexture";
import { markGlActivity } from "@/lib/gl/render-demand";
import { useVideoAsTexture, getTextureVideo } from "@/lib/gl/useVideoAsTexture";
import { playVideo, pauseVideo } from "@/lib/playVideo";
import useAnimation from "@/hooks/useAnimation";
import { EASE_CUSTOM_4 } from "@/lib/easing";
import { lerp, map } from "@/lib/math";
import { mouseState } from "@/lib/mouse";
import { useGlobalStore } from "@/stores/global";
import NineGLImageOverlay from "./NineGLImageOverlay";

const WithStreamingTexture = lazy(() => import("./StreamingTexture"));

const sharedGeometry = new PlaneGeometry(1, 1, 1, 1);
const _local = new Vector3();

function toSize(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The uploaded source is authoritative; CMS dimensions are a fallback. */
function resolveImageSize(tex, fallbackW, fallbackH) {
  const el = getTextureVideo(tex);
  return [
    toSize(el?.naturalWidth) ||
      toSize(el?.videoWidth) ||
      toSize(el?.width) ||
      toSize(fallbackW),
    toSize(el?.naturalHeight) ||
      toSize(el?.videoHeight) ||
      toSize(el?.height) ||
      toSize(fallbackH),
  ];
}

/** nine-ca cover: scale the sampled UV so the image fills the mesh. */
function coverScale(imageW, imageH, elementW, elementH) {
  const imageRatio = imageW / imageH;
  const meshAspect = elementW / elementH || 1;
  let scaleWidth = 1;
  let scaleHeight = 1;
  if (imageRatio > meshAspect) scaleWidth = imageRatio / meshAspect;
  else if (imageRatio < meshAspect) scaleHeight = meshAspect / imageRatio;
  return [scaleWidth, scaleHeight];
}

function buildImageMaterial({ map, darken = 0 }) {
  const uTransition = uniform(0);
  const uCursorTransition = uniform(0);
  const uGrayScale = uniform(0);
  const uDarken = uniform(darken);
  const uElementSize = uniform(new Vector2(1, 1));
  const uImageDimensions = uniform(new Vector2(1, 1));
  const uImageOffset = uniform(new Vector2(0, 0));
  const uImageScale = uniform(new Vector2(1, 1));
  const mapNode = tslTexture(map);

  const material = new MeshBasicNodeMaterial();
  material.transparent = true;
  material.depthWrite = false;

  material.fragmentNode = Fn(() => {
    const st = uv();
    // nine-ca vertex cover: vImageUV = 0.5 + (uv - 0.5) / uImageDimensions
    // Component-wise so TSL does not treat the vec2 uniform as a scalar.
    let textureUV = vec2(
      st.x.sub(0.5).div(uImageDimensions.x).add(0.5),
      st.y.sub(0.5).div(uImageDimensions.y).add(0.5),
    ).toVar();
    textureUV.assign(translateUV(textureUV, uImageOffset));
    textureUV.assign(scaleUV(textureUV, uImageScale, vec2(0.5)));

    const transitionScale = mapRange(
      uTransition,
      float(0),
      float(1),
      float(2),
      float(1),
    ).mul(
      mapRange(uCursorTransition, float(0), float(1), float(1), float(1.2)),
    );
    textureUV.assign(scaleUV(textureUV, vec2(transitionScale), vec2(0.5)));

    const sampled = mapNode.sample(textureUV);
    const border = roundedBorder(float(0), float(0), st, uElementSize);
    const inside = border.y;

    let final = sampled.rgb.toVar();
    final.assign(mix(final, final.mul(0.75), uCursorTransition));
    final.assign(final.mul(float(1).sub(uDarken)));
    final.assign(greyscale(final, uGrayScale));

    return vec4(final, inside.mul(uTransition).mul(sampled.a));
  })();

  return {
    material,
    uniforms: {
      uTransition,
      uCursorTransition,
      uGrayScale,
      uDarken,
      uElementSize,
      uImageDimensions,
      uImageOffset,
      uImageScale,
    },
    setMap: (tex) => {
      mapNode.value = tex;
    },
  };
}

const NineGLImageImpl = forwardRef(function NineGLImageImpl(
  {
    scale,
    tMap = null,
    isLink = true,
    useHover = true,
    hide = false,
    darken = 0,
    inViewport = true,
    onAnimateInComplete,
    onReady,
    i = 0,
    src,
    imageWidth = 0,
    imageHeight = 0,
    posterSrc: _posterSrc,
    textureSrc: _textureSrc,
    imgRef: _imgRef,
    isVideo: _isVideo,
    track,
    onShown,
    videoActive: _videoActive,
    ...props
  },
  ref,
) {
  const isMobileLayout = useGlobalStore((s) => s.isMobileLayout);
  const mesh = useRef();
  const group = useRef();
  const overlay = useRef();
  const visible = useRef(false);
  const hovered = useRef(false);
  const hasAnimatedIn = useRef(false);
  const [rot, _rot] = useMemo(() => [new Vector2(), new Vector2()], []);

  // Built once per element: the texture can be swapped later (poster or
  // preview → full image/video) through setMap without resetting the
  // material's entrance state.
  const hasMap = !!tMap;
  const built = useMemo(() => {
    if (!tMap) return null;
    return buildImageMaterial({ map: tMap, darken });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMap, darken]);

  useLayoutEffect(() => {
    if (!tMap || !built) return;
    const [textureWidth, textureHeight] = resolveImageSize(
      tMap,
      imageWidth,
      imageHeight,
    );
    const sx = toSize(scale?.x);
    const sy = toSize(scale?.y);
    if (!textureWidth || !textureHeight || !sx || !sy) return;

    const [scaleWidth, scaleHeight] = coverScale(
      textureWidth,
      textureHeight,
      sx,
      sy,
    );
    built.uniforms.uElementSize.value.set(sx, sy);
    built.uniforms.uImageDimensions.value.set(scaleWidth, scaleHeight);
    built.setMap(tMap);
    markGlActivity();
    onReady?.();
  }, [tMap, scale, built, onReady, imageWidth, imageHeight]);

  const {
    animateIn: animateInUp,
    animateOut: animateOutUp,
    isActive: isInUpActive,
  } = useAnimation({
    inParams: {
      ease: EASE_CUSTOM_4,
      duration: isMobileLayout ? 1 : 1.4,
      onUpdate: (v) => {
        group.current?.scale.setScalar(map(v, 0, 1, 0.5, 1));
        if (built) built.uniforms.uTransition.value = v;
      },
      onComplete: () => onAnimateInComplete?.(),
    },
    outParams: {
      duration: 0,
      onUpdate: (v) => {
        if (built) built.uniforms.uTransition.value = v;
      },
    },
  });

  const { animateIn: onZoomIn, animateOut: onZoomOut } = useAnimation({
    inParams: {
      ease: EASE_CUSTOM_4,
      duration: 1,
      onUpdate: (v) => {
        if (built) built.uniforms.uCursorTransition.value = v;
      },
    },
    outParams: {
      ease: EASE_CUSTOM_4,
      duration: 1,
      onUpdate: (v) => {
        if (built) built.uniforms.uCursorTransition.value = v;
      },
    },
  });

  // If a sibling suspends (video texture loading), React hides this subtree
  // and disconnects effects, killing an in-flight entrance tween. On reveal,
  // snap to the final state instead of staying frozen mid-animation.
  useEffect(() => {
    if (!built || !hasAnimatedIn.current || isInUpActive()) return;
    built.uniforms.uTransition.value = 1;
    group.current?.scale.setScalar(1);
    if (mesh.current && !hide) mesh.current.visible = visible.current;
  }, [built, hide, isInUpActive]);

  // Offscreen clips would otherwise keep decoding and compete for bandwidth
  // with the ones in view.
  useEffect(() => {
    const el = getTextureVideo(tMap);
    if (!el?.play || !hasAnimatedIn.current) return;
    if (inViewport) playVideo(el);
    else pauseVideo(el);
  }, [inViewport, tMap]);

  function resetAndPlayVideo(currentTexture) {
    const el = getTextureVideo(currentTexture);
    if (!el?.play) return;
    el.currentTime = 0;
    playVideo(el);
  }

  function handlePointerOver(_, override = false) {
    if (!visible.current || !useHover || isMobileLayout) return;
    if (!isLink && !override) return;
    if (!isMobileLayout) onZoomIn();
    overlay.current?.animateIn();
  }

  function handlePointerOut(_, override = false) {
    if (!useHover || isMobileLayout) return;
    if (!isLink && !override) return;
    onZoomOut();
    overlay.current?.animateOut();
  }

  useImperativeHandle(ref, () => ({
    animateIn: () => {
      if (!mesh.current || hasAnimatedIn.current) return;
      hasAnimatedIn.current = true;
      resetAndPlayVideo(tMap);
      animateInUp();
      if (!hide) {
        visible.current = true;
        mesh.current.visible = true;
      }
      onShown?.();
    },
    animateOut: () => {
      if (!mesh.current || !visible.current) return;
      animateOutUp();
      if (!hide) {
        visible.current = false;
        mesh.current.visible = false;
      }
      hasAnimatedIn.current = false;
    },
    group: group.current,
    getGroup: () => group.current,
    visible: () => visible.current,
    playVideo: () => resetAndPlayVideo(tMap),
    stopVideo: () => pauseVideo(getTextureVideo(tMap)),
    seekVideo: (time) => {
      const el = getTextureVideo(tMap);
      if (el) el.currentTime = time;
    },
    // Hover comes from the DOM element (NineGLImageElement), not from a
    // raycast against the mesh: the hover tilt moves the mesh's edges, so at
    // an edge the ray kept flipping between hit and miss and the image shook.
    domPointer: (over) => {
      hovered.current = over;
      if (over) handlePointerOver(null, false);
      else handlePointerOut(null, false);
    },
    triggerPointerOver: () => handlePointerOver(null, true),
    triggerPointerOut: () => handlePointerOut(null, true),
    getElementSize: () => scale,
  }));

  useFrame((state, delta) => {
    if (!useHover || !inViewport || isMobileLayout || !group.current) return;
    // Tilt from the pointer's position over the (untransformed) DOM element,
    // in the same -0.5..0.5 range the mesh-local raycast used to give.
    const box = hovered.current ? track?.current : null;
    if (box) {
      const r = box.getBoundingClientRect();
      const x = (mouseState.mouse.x - r.left) / (r.width || 1) - 0.5;
      const y = 0.5 - (mouseState.mouse.y - r.top) / (r.height || 1);
      rot.set(Math.max(-0.5, Math.min(0.5, x)), Math.max(-0.5, Math.min(0.5, y)));
    } else {
      rot.set(0, 0);
    }
    _rot.x = lerp(_rot.x, rot.x, 0.1, delta);
    _rot.y = lerp(_rot.y, rot.y, 0.1, delta);
    const m = 0.25;
    group.current.rotation.set(_rot.y * -m, _rot.x * m, 0);
  });

  if (!built || !tMap) return null;

  const sx = scale?.x || 1;
  const sy = scale?.y || 1;

  return (
    <group ref={group} {...props}>
      <mesh
        ref={mesh}
        name={`NineGLImage-${i}-${src || ""}`}
        scale={[sx, sy, 1]}
        geometry={sharedGeometry}
        visible={false}
      >
        <primitive object={built.material} attach="material" />
      </mesh>
      {!isMobileLayout && isLink && (
        <NineGLImageOverlay z={0.5} scale={scale} ref={overlay} />
      )}
    </group>
  );
});

/**
 * A small still shown on the GL plane while the real media downloads: the
 * first frame of a video (generated at build time) or a small srcset
 * candidate of an image. Without it a slow cover stays an empty gap.
 */
function usePosterTexture(posterSrc, skip) {
  const gl = useThree((s) => s.gl);
  const [texture, setTexture] = useState(null);

  useEffect(() => {
    if (!posterSrc || skip) return;
    let cancelled = false;
    let tex;
    let bitmap;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.src = posterSrc;
    img
      .decode()
      .then(async () => {
        if (cancelled) return;
        try {
          bitmap = await createImageBitmap(img);
        } catch {
          bitmap = null;
        }
        if (cancelled) {
          bitmap?.close();
          return;
        }
        tex = new Texture();
        tex.colorSpace = SRGBColorSpace;
        tex.flipY = true;
        tex.image = bitmap || img;
        tex.needsUpdate = true;
        gl.initTexture?.(tex);
        setTexture(tex);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      tex?.dispose();
      bitmap?.close();
      setTexture(null);
    };
  }, [posterSrc, skip, gl]);

  return texture;
}

// No poster texture for videos: the plane waits until the video is really
// playing, while the DOM placeholder shows the poster and "Video laden".
// Then the plane animates in with moving pixels instead of a black or frozen
// frame. Loading only starts once the video is in view or about to animate
// in (`active`), so videos further down never compete with the first view.
function WithVideoTexture({ imgRef, src, active, children }) {
  const texture = useVideoAsTexture(imgRef, src, active);
  return texture ? children(texture) : null;
}

function WithImageRefTexture({ textureSrc, posterSrc, children }) {
  const texture = useUrlTexture(textureSrc);
  const poster = usePosterTexture(posterSrc, !!texture);
  const current = texture || poster;
  return current ? children(current) : null;
}

const NineGLImage = forwardRef(function NineGLImage(props, ref) {
  const { tMap, isVideo, src, imgRef, posterSrc, textureSrc, videoActive = true } = props;
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    if (tMap) gl.initTexture?.(tMap);
  }, [gl, tMap]);

  if (tMap) return <NineGLImageImpl ref={ref} {...props} tMap={tMap} />;

  if (isVideo) {
    const VideoSource = src?.endsWith(".m3u8") ? WithStreamingTexture : WithVideoTexture;
    return (
      <VideoSource imgRef={imgRef} src={src} posterSrc={posterSrc} active={videoActive}>
        {(texture) => <NineGLImageImpl ref={ref} {...props} tMap={texture} />}
      </VideoSource>
    );
  }

  return (
    <WithImageRefTexture textureSrc={textureSrc} posterSrc={posterSrc}>
      {(texture) => <NineGLImageImpl ref={ref} {...props} tMap={texture} />}
    </WithImageRefTexture>
  );
});

export default NineGLImage;
