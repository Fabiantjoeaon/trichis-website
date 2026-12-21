import { useMemo } from "react";
import BorderedIcon from "@/components/ui/BorderedIcon";
import CmsHtml from "@/components/ui/CmsHtml";
import NineGLImageElement from "@/components/gl/NineGLImage/NineGLImageElement";
import { useGlobalStore } from "@/stores/global";
import { pickMedia } from "@/hooks/useResponsiveMedia";
import { boundedNumber } from "@/lib/home-layout";
import ColumnGlyphs from "./ColumnGlyphs";

export const columnRowTypeNames = {
  image: "ImagecolumnRecord",
  text: "TextcolumnRecord",
  empty: "EmptycolumnRecord",
};

function ColumnTextItem({ text, cta, align = "center", textAlign, applyMarginBottom }) {
  const alignMap = {
    top: "flex-start",
    center: "center",
    bottom: "flex-end",
  };

  return (
    <div
      className={`column-text${applyMarginBottom ? " has-mb" : ""}`}
      style={{ justifyContent: alignMap[align] || "center",
        textAlign: ["left", "center", "right"].includes(textAlign) ? textAlign : undefined }}
    >
      <div className="column-text__inner">
        <CmsHtml text={text} />
        {cta && (
          <BorderedIcon
            dontTriggerPageTransition={cta.isExternal}
            className="column-text__cta"
            text={cta.text}
            href={cta.url}
          />
        )}
      </div>
    </div>
  );
}

export default function ColumnRow({
  data,
  className = "",
  isImageColumnAndNextItemIsImageColumn,
  isJustTextColumn,
  isColumnRowAndNeedsMoreSpacingBottom,
}) {
  const isMobileLayout = useGlobalStore((s) => s.isMobileLayout);
  const theme = useGlobalStore((s) => s.theme);
  const allColumns = data?.columns || [];

  // Lines at the end of the row that hold only empty columns add nothing but
  // vertical space (every column gets the row's top and bottom margin), so
  // they are left out. Lines are worked out the way flex-wrap breaks them.
  const columns = useMemo(() => {
    const widthOf = (c) =>
      boundedNumber(isMobileLayout ? (c.mobileWidth ?? 100) : c.width, 100, 0, 100);
    const lines = [];
    let line = [];
    let sum = 0;
    allColumns.forEach((c) => {
      const w = widthOf(c);
      if (line.length && sum + w > 100.5) {
        lines.push(line);
        line = [];
        sum = 0;
      }
      line.push(c);
      sum += w;
    });
    if (line.length) lines.push(line);
    while (
      lines.length > 1 &&
      lines[lines.length - 1].every((c) => c.__typename === columnRowTypeNames.empty)
    ) {
      lines.pop();
    }
    return lines.flat();
  }, [allColumns, isMobileLayout]);

  // A row of only empty columns is a spacer the editor placed for desktop.
  const isEmptyRow =
    columns.length > 0 &&
    columns.every((c) => c.__typename === columnRowTypeNames.empty);

  const hasMultipleColumns = useMemo(() => {
    if (isMobileLayout) return columns.some((c) => (c.mobileWidth ?? 100) < 100);
    return columns.some((c) => c.width < 100);
  }, [columns, isMobileLayout]);

  return (
    <div
      id={data?.anchorId || undefined}
      className={`column-row-wrap inner-width${hasMultipleColumns ? " multi" : ""}${isColumnRowAndNeedsMoreSpacingBottom ? " more-bottom" : ""}${isJustTextColumn ? " is-text-row" : ""}${isEmptyRow ? " is-empty-row" : ""}`}
    >
      <ColumnGlyphs glyphs={data?.glyphs} />
      {columns.map((column, index) => {
        const {
          __typename,
          width: _width,
          mobileWidth: _mobileWidth,
          image: _image,
          darkImage,
          text,
          ...rest
        } = column;
        const mobileWidth = _mobileWidth !== null && _mobileWidth !== undefined
          ? _mobileWidth
          : 100;
        const width = boundedNumber(isMobileLayout ? mobileWidth : _width, 100, 0, 100);

        const style = {
          "--width": `${width}%`,
          "--gap-share": 1 - width / 100,
          ...(width === 0 ? { display: "none" } : null),
          marginBottom: isImageColumnAndNextItemIsImageColumn ? "150rem" : "0",
          ...(isJustTextColumn ? { margin: "250rem 0" } : null),
        };

        const image = pickMedia(theme === "dark" && darkImage?.url ? darkImage : _image, isMobileLayout);
        const isVideo = !!image?.isVideo;

        return (
          <div
            className={`column-row ${className} ${__typename || ""}`}
            key={index}
            style={style}
          >
            <ColumnGlyphs glyphs={data?.glyphs} column={index + 1} />
            {__typename === columnRowTypeNames.image && image && (
              <NineGLImageElement
                className={
                  isVideo ? "column-row-image-video" : "column-row-image"
                }
                isLink={false}
                src={image.url}
                srcSet={image.srcSet}
                alt={image.alt || ""}
                width={image.width}
                height={image.height}
                isVideo={isVideo}
                externalVideo={isVideo ? image.externalVideo : null}
                offset={0.1}
              />
            )}
            {__typename === columnRowTypeNames.text && text && (
              <ColumnTextItem
                text={text}
                width={width}
                mobileWidth={mobileWidth}
                applyMarginBottom={mobileWidth === 100}
                {...rest}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
