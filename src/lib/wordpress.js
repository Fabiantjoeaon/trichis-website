// WordPress data source: fetches via WPGraphQL and maps everything into the
// normalized content shape used by the components.
//
// The normalized shape intentionally matches nine-ca's DatoCMS responses
// (same __typename discriminators, same field names) so components ported
// from nine-ca consume data unchanged, and the seed-JSON fallback
// (seed-source.js) can pass Dato exports through untouched.

import { gqlFetch } from "./graphql.js";
import { LAYOUT_TO_TYPENAME, assignAnchors, isVideoMedia, withMobile } from "./normalize.js";
import {
  allPagesQuery,
  allProjectsQuery,
  ALL_SERVICES_QUERY,
  MOBILE_MEDIA_PROBE,
  projectQuery,
  serviceQuery,
  siteSettingsQuery,
} from "./queries.js";

// CMS controls can be deployed independently of the frontend.
// Detect these additions once per process; all content still comes from WP.
const contentTypes = [
  "PageBuilderPageBlocksHomeHeroLayout",
  "PageBuilderPageBlocksHomeWhatWeDoLayout",
  "PageBuilderPageBlocksHomeWhatWeveCreatedLayout",
  "PageBuilderPageBlocksHowWeDoItLayout",
  "PageBuilderPageBlocksTeamLayout",
  MOBILE_MEDIA_PROBE[0],
  "MediaItem",
  "Footer",
  "ProjectDetailsPageBlocksSectionLineLayout",
  "ProjectDetailsPageBlocksCtaSectionLayout",
  ...["PageBuilder", "ProjectDetails", "ServiceDetails"].flatMap((context) => [
    `${context}PageBlocksColumnRowLayout`, `${context}PageBlocksColumns`,
  ]),
];
let contentFieldsPromise;
function getContentFields() {
  contentFieldsPromise ??= gqlFetch(`query ContentFields {
    ${contentTypes.map((type) => `${type}: __type(name: "${type}") { fields { name } }`).join("\n")}
  }`).then((schema) => {
    const fields = new Map(contentTypes.filter((type) => schema[type]).map((type) => [type,
      new Set((schema[type]?.fields ?? []).map((field) => field.name)),
    ]));
    return (type, field) => field ? (fields.get(type)?.has(field) ?? false) : fields.has(type);
  }).catch((error) => {
    contentFieldsPromise = undefined;
    throw error;
  });
  return contentFieldsPromise;
}

// Every query goes through here. When the plugin exposes it, each media item
// also asks for its Vimeo/YouTube link (MediaItem.externalVideoUrl); before
// that the field is left out so the build never queries a missing field.
async function wpFetch(query, variables) {
  const hasField = await getContentFields();
  const withLink = hasField("MediaItem", "externalVideoUrl")
    ? query.replace(/\bmimeType\b/g, "mimeType\n    externalVideoUrl")
    : query;
  return gqlFetch(withLink, variables);
}

// wpgraphql-acf types every `select` as a list, even when the field is
// single-value, so choice fields arrive as ["image"] rather than "image".
function choice(value) {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

// ── media ──────────────────────────────────────────────────────────────

function mediaPx(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// WordPress' generated sizes that keep the original's proportions (so not
// the square thumbnail crop), smallest first, ending with the original.
function mapSrcSet(url, width, height, sizes) {
  if (!width || !height || !sizes?.length) return null;
  const candidates = sizes
    .map((size) => ({ url: size.sourceUrl, width: mediaPx(size.width), height: mediaPx(size.height) }))
    .filter((size) => size.url && size.width && size.height && size.width < width
      && Math.abs(size.width / size.height - width / height) < 0.02)
    .sort((a, b) => a.width - b.width)
    .map(({ url, width }) => ({ url, width }));
  return candidates.length ? [...candidates, { url, width }] : null;
}

function mapMedia(media) {
  const node = media?.node ?? media;
  if (!node || typeof node !== "object") return null;
  const url = node.sourceUrl || node.mediaItemUrl || node.url;
  if (!url) return null;
  const width = mediaPx(node.mediaDetails?.width ?? node.width);
  const height = mediaPx(node.mediaDetails?.height ?? node.height);
  const isVideo = isVideoMedia(node.mimeType, url);
  return {
    url,
    alt: node.altText || node.alt || null,
    width,
    height,
    isVideo,
    srcSet: isVideo || /\.gif(\?|$)/i.test(url) ? null : mapSrcSet(url, width, height, node.mediaDetails?.sizes),
    externalVideo: isVideo ? node.externalVideoUrl || null : null,
  };
}

function mapResponsiveMedia(source, field) {
  const mobileField = `mobile${field[0].toUpperCase()}${field.slice(1)}`;
  return withMobile(mapMedia(source?.[field]), mapMedia(source?.[mobileField]));
}

// ── blocks ─────────────────────────────────────────────────────────────

function layoutName(gqlTypename) {
  for (const suffix of Object.keys(LAYOUT_TO_TYPENAME)) {
    if (gqlTypename?.endsWith(suffix)) return suffix;
  }
  return null;
}

function mapColumn(col) {
  const type = choice(col.columnType);
  if (type === "image") {
    return {
      __typename: "ImagecolumnRecord",
      image: mapResponsiveMedia(col, "media"),
      darkImage: mapMedia(col.darkMedia),
      width: col.width,
      mobileWidth: col.mobileWidth,
    };
  }
  if (type === "text") {
    return {
      __typename: "TextcolumnRecord",
      width: col.width,
      mobileWidth: col.mobileWidth,
      text: col.text,
      align: choice(col.align),
      textAlign: choice(col.textAlign),
      cta: col.ctaText
        ? { text: col.ctaText, url: col.ctaUrl, isExternal: !!col.ctaIsExternal }
        : null,
    };
  }
  return {
    __typename: "EmptycolumnRecord",
    width: col.width,
    mobileWidth: col.mobileWidth,
  };
}

function mapBlock(typename, block) {
  switch (typename) {
    case "PageheaderRecord":
      return {
        sectionTitle: block.sectionTitle,
        title: block.title,
        titleBottom: block.titleBottom,
        paragraph: block.paragraph,
        ctaText: block.ctaText,
        ctaLink: block.ctaLink,
      };
    case "ProjectheaderRecord":
      return {
        sectionTitle: block.sectionTitle,
        bigTitle: block.bigTitle,
        paragraphHeader: block.paragraphHeader,
        paragraph: block.paragraph,
      };
    case "ParagraphRecord":
      return { content: block.content };
    case "SectionlineRecord":
      return { title: block.title };
    case "ScrollingTitleRecord":
      return { text: block.text };
    case "ColumnrowRecord":
      return {
        columns: (block.columns ?? []).map(mapColumn),
        glyphs: (block.glyphs ?? []).map((glyph) => ({
          ...glyph, variant: choice(glyph.variant), layer: choice(glyph.layer),
          glyphMedia: mapMedia(glyph.glyphMedia),
        })),
      };
    case "ProjectnumberRecord":
      return {
        sectionTitle: block.sectionTitle,
        titleLeft: block.titleLeft,
        titleRight: block.titleRight,
        numbers: (block.numbers ?? []).map((n) => ({
          number: n.number,
          text: n.text,
        })),
      };
    case "AccordionRecord":
      return {
        title: block.title,
        media: mapResponsiveMedia(block, "media"),
        items: (block.items ?? []).map((item) => ({
          question: item.question,
          answer: item.answer,
        })),
      };
    case "CtasectionRecord":
      return {
        title: block.title,
        ctaText: block.ctaText,
        ctaLink: block.ctaLink,
      };
    case "FormSectionRecord":
      return {
        title: block.title,
        subtitle: block.subtitle,
        formName: block.formName,
        ctaText: block.ctaText,
        successTitle: block.successTitle,
        successMessage: block.successMessage,
        formFields: (block.formFields ?? []).map((f) => ({
          label: f.label,
          name: f.name,
          fieldType: choice(f.fieldType),
          required: !!f.required,
          options: f.options,
          placeholder: f.placeholder,
          width: choice(f.width),
        })),
      };

    // ── page sections ──
    case "HomeheroRecord":
      return {
        fullscreen: block.fullscreen ?? true,
        media: mapResponsiveMedia(block, "media"),
      };
    case "HomewhoweareRecord":
      return { sectionTitle: block.sectionTitle, body: block.body };
    case "HomewhatwedoRecord":
      return {
        glyphMedia: mapMedia(block.glyphMedia),
        glyphMobilePosition: choice(block.glyphMobilePosition),
        glyphHideOnMobile: !!block.glyphHideOnMobile,
        sectionTitle: block.sectionTitle,
        intro: block.intro,
        services: (block.services ?? []).map((s) => ({
          label: s.label,
          link: s.link,
          media: mapResponsiveMedia(s, "media"),
        })),
      };
    case "HomewhatwevecreatedRecord":
      return {
        sectionTitle: block.sectionTitle,
        projectRows: (block.projectRows ?? []).map((row) => ({
          ...row, projectSlug: choice(row.projectSlug), alignment: choice(row.alignment),
          imageRatio: choice(row.imageRatio), glyphPosition: choice(row.glyphPosition),
          glyphMobilePosition: choice(row.glyphMobilePosition),
          glyphMedia: mapMedia(row.glyphMedia),
        })),
        ctaText: block.ctaText,
        ctaLink: block.ctaLink,
      };
    case "HowwedoitRecord":
      return {
        title: block.title,
        intro: block.intro,
        cards: (block.cards ?? []).map((c) => ({
          title: c.title,
          textTop: c.textTop,
          textBottom: c.textBottom,
        })),
      };
    case "HomeshowreelRecord":
      return {
        textTop: block.textTop,
        textBottom: block.textBottom,
        media: mapResponsiveMedia(block, "media"),
      };
    case "LinkbandRecord":
      return { title: block.title, link: block.link };
    case "ServiceheroRecord":
      return {
        title: block.title,
        headerText: block.headerText,
        paragraph: block.paragraph,
        ctaText: block.ctaText,
        ctaLink: block.ctaLink,
      };
    case "AboutheroRecord":
      return { brandText: block.brandText, brandMobile: block.brandMobile };
    case "AboutintroRecord":
      return {
        sectionTitle: block.sectionTitle,
        scrollingText: block.scrollingText,
        lead: block.lead,
        ctaText: block.ctaText,
        ctaLink: block.ctaLink,
        imageA: mapResponsiveMedia(block, "imageA"),
        imageB: mapResponsiveMedia(block, "imageB"),
        imageWide: mapResponsiveMedia(block, "imageWide"),
        body: block.body,
      };
    case "OfficesRecord":
      return {
        sectionTitle: block.sectionTitle,
        intro: block.intro,
        offices: (block.offices ?? []).map((o) => ({
          title: o.title,
          address: o.address,
          media: mapResponsiveMedia(o, "media"),
        })),
      };
    case "TeamRecord":
      return {
        sectionTitle: block.sectionTitle,
        members: (block.members ?? []).map((m) => ({
          name: m.name,
          role: m.role,
          media: mapResponsiveMedia(m, "media"),
        })),
      };
    case "ExpertisesRecord":
      return {
        sectionTitle: block.sectionTitle,
        heading: block.heading,
        body: block.body,
        ctaText: block.ctaText,
        ctaLink: block.ctaLink,
      };
    case "ServiceteaserRecord":
      return {
        sectionTitle: block.sectionTitle,
        fullServiceName: block.fullServiceName,
        serviceName: block.serviceName,
        serviceNameBottom: block.serviceNameBottom,
        paragraphs: (block.paragraphs ?? []).map((p) => p.text),
        ctaText: block.ctaText,
        ctaLink: block.ctaLink,
        rows: (block.rows ?? []).map((row) => ({
          columns: (row.columns ?? []).map((c) => ({
            width: c.width,
            media: mapResponsiveMedia(c, "media"),
          })),
        })),
        trailingText: block.trailingText,
        trailingCtaText: block.trailingCtaText,
        trailingCtaLink: block.trailingCtaLink,
      };
    default:
      return null;
  }
}

export function mapBlocks(blocks) {
  const result = [];
  for (const block of blocks ?? []) {
    const layout = layoutName(block.__typename);
    if (!layout) continue;
    const typename = LAYOUT_TO_TYPENAME[layout];
    const mapped = mapBlock(typename, block);
    if (!mapped) continue;
    result.push({ __typename: typename, ...mapped });
  }
  return assignAnchors(result);
}

// ── entities ───────────────────────────────────────────────────────────

function mapSeo(seo) {
  if (!seo) return null;
  return {
    title: seo.seoTitle || null,
    description: seo.seoDescription || null,
    ogImage: seo.ogImage?.node?.sourceUrl || null,
    noindex: !!seo.noindex,
  };
}

function mapProject(node) {
  if (!node) return null;
  const d = node.projectDetails ?? {};
  return {
    id: node.id,
    title: node.title,
    slug: node.slug,
    year: d.year,
    featured: !!d.featured,
    featuredOrder: d.featuredOrder,
    deliverables: (node.deliverables?.nodes ?? []).map((t) => ({
      id: t.databaseId,
      title: t.name,
    })),
    coverImage: mapResponsiveMedia(d, "cover"),
    mobileCoverImage: mapMedia(d.mobileCover),
    featuredImage: withMobile(
      mapMedia(node.featuredImage) || mapMedia(d.featuredMedia),
      mapMedia(d.mobileFeaturedMedia),
    ),
    seo: mapSeo(node.seo),
    content: mapBlocks(d.pageBlocks),
  };
}

function mapService(node) {
  if (!node) return null;
  const d = node.serviceDetails ?? {};
  return {
    id: node.id,
    title: node.title,
    slug: node.slug,
    header: d.header
      ? {
          headertext: d.header.headerText,
          paragraph: d.header.paragraph,
          cta: d.header.ctaText
            ? { text: d.header.ctaText, url: d.header.ctaUrl }
            : null,
        }
      : null,
    seo: mapSeo(node.seo),
    content: mapBlocks(d.pageBlocks),
  };
}

function mapPage(node) {
  if (!node) return null;
  const b = node.pageBuilder ?? {};
  return {
    id: node.id,
    title: node.title,
    slug: node.slug,
    pageKey: choice(b.pageKey) ?? "custom",
    coverImage: mapResponsiveMedia(b, "cover"),
    mobileCoverImage: mapMedia(b.mobileCover),
    seo: mapSeo(node.seo),
    content: mapBlocks(b.pageBlocks),
  };
}

// ── public API ─────────────────────────────────────────────────────────

export async function getProjects() {
  const data = await wpFetch(allProjectsQuery(await getContentFields()));
  return (data.projects?.nodes ?? []).map(mapProject);
}

export async function getFeaturedProjects() {
  const projects = await getProjects();
  return projects
    .filter((p) => p.featured)
    .sort((a, b) => (a.featuredOrder ?? 0) - (b.featuredOrder ?? 0));
}

export async function getProject(slug) {
  const data = await wpFetch(projectQuery(await getContentFields()), { slug });
  return mapProject(data.project);
}

export async function getServices() {
  const data = await wpFetch(ALL_SERVICES_QUERY);
  return data.services?.nodes ?? [];
}

export async function getService(slug) {
  const data = await wpFetch(serviceQuery(await getContentFields()), { slug });
  return mapService(data.service);
}

async function getAllPages() {
  const data = await wpFetch(allPagesQuery(await getContentFields()));
  return (data.pages?.nodes ?? []).map(mapPage);
}

export async function getPageByKey(key) {
  const pages = await getAllPages();
  return pages.find((p) => p.pageKey === key) ?? null;
}

/** Every page except the homepage, which is the index route. */
export async function getAllRoutablePages() {
  const pages = await getAllPages();
  return pages.filter((p) => p.pageKey !== "home" && p.slug);
}

export async function getCustomPages() {
  const pages = await getAllPages();
  return pages.filter((p) => p.pageKey === "custom");
}

export async function getCustomPage(slug) {
  const pages = await getCustomPages();
  return pages.find((p) => p.slug === slug) ?? null;
}

export async function getSiteSettings() {
  const data = await wpFetch(siteSettingsQuery(await getContentFields()));
  const s = data.siteSettings ?? {};
  return {
    general: {
      siteName: s.general?.siteName ?? "",
      logo: s.general?.logo?.node?.sourceUrl ?? null,
      logoAlt: s.general?.logoAlt?.node?.sourceUrl ?? null,
      favicon: mapMedia(s.general?.favicon)?.url ?? null,
      faviconType: s.general?.favicon?.node?.mimeType ?? null,
      seoTitleSuffix: s.general?.seoTitleSuffix ?? "",
      seoDefaultDescription: s.general?.seoDefaultDescription ?? "",
      seoDefaultOgImage: s.general?.seoDefaultOgImage?.node?.sourceUrl ?? null,
    },
    navLinks: s.navigation?.navLinks ?? [],
    menuFooterLinks: s.navigation?.menuFooterLinks ?? [],
    footer: {
      formEnabled: s.footer?.footerFormEnabled ?? true,
      form: s.footer?.footerForm ? {
        ...s.footer.footerForm,
        formFields: (s.footer.footerForm.formFields ?? []).map((f) => ({ ...f, fieldType: choice(f.fieldType), width: choice(f.width) })),
      } : null,
      leadHead: s.footer?.footerLeadHead ?? "",
      leadBody: s.footer?.footerLeadBody ?? "",
      offices: s.footer?.footerOffices ?? [],
      email: s.footer?.footerEmail ?? "",
      phone: s.footer?.footerPhone ?? "",
      socialLinks: s.footer?.footerSocialLinks ?? [],
      legalItems: s.footer?.footerLegalItems ?? [],
      ctaTitle: s.footer?.footerCtaTitle ?? "",
      ctaText: s.footer?.footerCtaText ?? "",
      ctaLink: s.footer?.footerCtaLink ?? "",
    },
    cookieBanner: {
      title: s.cookieBanner?.cookieTitle ?? "",
      message: s.cookieBanner?.cookieMessage ?? "",
      accept: s.cookieBanner?.cookieAccept ?? "",
      reject: s.cookieBanner?.cookieReject ?? "",
      moreLabel: s.cookieBanner?.cookieMoreLabel ?? "",
      privacyUrl: s.cookieBanner?.privacyDocument?.node?.mediaItemUrl ?? null,
    },
    notFound: {
      title: s.notFound?.notFoundTitle ?? "",
      body: s.notFound?.notFoundBody ?? "",
      ctaText: s.notFound?.notFoundCtaText ?? "",
      ctaLink: s.notFound?.notFoundCtaLink ?? "",
    },
    uiStrings: Object.fromEntries(
      (s.uiStrings?.uiStrings ?? []).map((u) => [u.stringKey, u.text]),
    ),
  };
}
