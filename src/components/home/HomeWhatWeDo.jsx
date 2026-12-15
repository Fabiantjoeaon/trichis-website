import { useEffect, useId, useRef, useState } from "react";
import TransitionLink from "@/components/ui/TransitionLink";
import SplitText from "@/components/ui/SplitText";
import BorderedIcon from "@/components/ui/BorderedIcon";
import usePageEnter from "@/hooks/usePageEnter";
import useResponsiveMedia from "@/hooks/useResponsiveMedia";
import HomeGlyph from "./HomeGlyph";
import { playVideo, pauseVideo } from "@/lib/playVideo";
import { srcSetAttr } from "@/lib/normalize";

function ServiceButton({ service, selected, panelId, onSelect }) {
  const label = useRef(null);
  usePageEnter(() => label.current?.animateIn({ duration: 0.01, delay: 0 }));
  const hover = (active) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    label.current?.[active ? "hoverIn" : "hoverOut"]({ duration: 0.45 });
  };
  return (
    <button type="button" aria-label={service.label} aria-pressed={selected} aria-controls={panelId}
      onClick={onSelect}
      onMouseEnter={() => { onSelect(); hover(true); }}
      onMouseLeave={(event) => { if (document.activeElement !== event.currentTarget) hover(false); }}
      onFocus={() => { onSelect(); hover(true); }}
      onBlur={(event) => { if (!event.currentTarget.matches(":hover")) hover(false); }}>
      <SplitText ref={label} tag="span" type="chars" animation="charDoubleClipped"
        className="home-services__label" aria-hidden="true">{service.label}</SplitText>
    </button>
  );
}

function ServiceMedia({ service, active, inView }) {
  const video = useRef(null);
  const media = useResponsiveMedia(service.media);
  const playing = active && inView;
  useEffect(() => {
    if (!video.current) return;
    if (playing) playVideo(video.current);
    else pauseVideo(video.current);
  }, [playing, media?.url]);
  if (!media?.url) return null;
  return media.isVideo ? (
    <video ref={video} src={media.url} loop muted playsInline preload={playing ? "auto" : "none"} />
  ) : <img src={media.url} srcSet={srcSetAttr(media)} sizes="100vw" alt={media.alt || service.label}
    loading="lazy" decoding="async" />;
}

function NavArrow({ direction, label, onClick }) {
  return (
    <BorderedIcon
      className={`home-services__arrow home-services__arrow--${direction < 0 ? "prev" : "next"}`}
      icon={direction < 0 ? "chevronLeft" : "chevronRight"}
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onClick();
      }}
    />
  );
}

export default function HomeWhatWeDo({ data, currentService } = {}) {
  const services = data?.services ?? [];
  const [currIndex, setCurrIndex] = useState(Math.max(0,
    services.findIndex((service) => service.link?.endsWith(`/${currentService}`))));
  const panelId = useId();
  const nav = useRef(null);
  const panel = useRef(null);
  const [inView, setInView] = useState(false);
  const [visited, setVisited] = useState(() => new Set([currIndex]));

  useEffect(() => {
    setVisited((seen) => (seen.has(currIndex) ? seen : new Set(seen).add(currIndex)));
  }, [currIndex]);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting),
      { rootMargin: "25% 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const move = (direction) =>
    setCurrIndex((index) => (index + direction + services.length) % services.length);

  useEffect(() => {
    const scroller = nav.current;
    const item = scroller?.children[currIndex];
    if (!item || scroller.scrollWidth <= scroller.clientWidth) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    scroller.scrollTo({
      left: item.offsetLeft - (scroller.clientWidth - item.offsetWidth) / 2,
      behavior: reduce ? "auto" : "smooth",
    });
  }, [currIndex]);

  return (
    <section className="home-services home-section" id={data?.anchorId}>
      <SplitText tag="h2" animateOnScroll>{data?.sectionTitle}</SplitText>
      <div className="home-services__intro">
        <SplitText tag="div" className="home-copy" animateOnScroll>{data?.intro}</SplitText>
        <HomeGlyph variant="services"
          className={`home-services__glyph home-services__glyph--m-${["left", "center", "right"].includes(data?.glyphMobilePosition) ? data.glyphMobilePosition : "right"}${data?.glyphHideOnMobile ? " home-glyph--hide-mobile" : ""}`}
          media={data?.glyphMedia} />
      </div>
      {services.length > 0 && (
        <>
          <div className="home-services__nav-wrap">
            <NavArrow direction={-1} label="Previous service" onClick={() => move(-1)} />
            <div className="home-services__nav" ref={nav} aria-label={data?.sectionTitle}>
              {services.map((service, index) => (
                <ServiceButton key={index} service={service} selected={index === currIndex}
                  panelId={panelId} onSelect={() => setCurrIndex(index)} />
              ))}
            </div>
            <NavArrow direction={1} label="Next service" onClick={() => move(1)} />
          </div>
          <div className="home-services__media" id={panelId} ref={panel}>
            {services.map((service, index) => {
              const active = index === currIndex;
              const media = visited.has(index) && <ServiceMedia service={service} active={active} inView={inView} />;
              return (
                <div key={index} className={`home-services__slide${active ? " is-active" : ""}`}
                  aria-hidden={!active} inert={!active}>
                  {service.link ? (
                    <TransitionLink href={service.link} aria-label={service.label} tabIndex={active ? 0 : -1}>
                      {media}
                    </TransitionLink>
                  ) : media}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
