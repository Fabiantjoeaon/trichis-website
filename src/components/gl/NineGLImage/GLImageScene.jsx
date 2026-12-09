import { Suspense } from "react";
import ScrollScene from "../ScrollScene";
import NineGLImage from "./index";

export default function GLImageScene({ track, animateOnScroll, imageRef, ...props }) {
  return (
    <ScrollScene
      track={track}
      hideOffscreen={animateOnScroll}
      overrideVisible={!animateOnScroll}
      inViewportMargin="20%"
    >
      {(scrollSceneProps) => (
        // Own boundary: a suspending texture (video canplay) must not
        // hide sibling images and kill their in-flight entrance tweens
        <Suspense fallback={null}>
          <NineGLImage ref={imageRef} {...scrollSceneProps} {...props} />
        </Suspense>
      )}
    </ScrollScene>
  );
}
