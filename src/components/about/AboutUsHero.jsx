import { lazy, Suspense, useRef } from "react";
import UseCanvas from "@/components/gl/UseCanvas";

const HeroGridScene = lazy(() => import("@/components/gl/HeroGrid/Scene"));

export default function AboutUsHero({ data }) {
  const track = useRef(null);

  return (
    <section
      ref={track}
      id={data?.anchorId || undefined}
      className="about-hero home-hero"
    >
      <div className="about-hero__grid" aria-hidden="true">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="about-hero__cell" />
        ))}
      </div>
      <UseCanvas id="about-hero-grid">
        <Suspense fallback={null}>
          <HeroGridScene
            track={track}
            brandText={data?.brandText ?? ""}
            brandMobile={data?.brandMobile ?? ""}
          />
        </Suspense>
      </UseCanvas>
    </section>
  );
}
