// GraphQL queries for the WPGraphQL backend.
//
// Content model (mirrors nine-ca's DatoCMS models):
// - `project` CPT: projectDetails group (year, featured, cover/mobile/featured
//   media, page_blocks flexible content) + deliverable taxonomy terms.
// - `service` CPT: serviceDetails group (header + page_blocks).
// - WP Pages: pageBuilder group (pageKey + cover media + page_blocks).
// - Site-wide settings live on one options page (`siteSettings`).
// - Single-language site (NL) — no language filtering anywhere.

// One media library item. `mimeType` is what tells the front end whether to
// render an image or a video, so nothing has to be configured per field.
// `sourceUrl` resolves image sizes and is null on a video, hence mediaItemUrl.
const MEDIA = /* GraphQL */ `
  node {
    sourceUrl
    mediaItemUrl
    altText
    mimeType
    mediaDetails {
      width
      height
      sizes {
        sourceUrl
        width
        height
      }
    }
  }
`;

// Media fields have an optional `mobile{Field}` sibling. Older installs lack
// all of them at once, so one field stands in for the lot.
export const MOBILE_MEDIA_PROBE = ["ProjectDetails", "mobileFeaturedMedia"];

function mediaFields(hasField, ...names) {
  const mobile = hasField(...MOBILE_MEDIA_PROBE);
  return names
    .map((name) => {
      const mobileName = `mobile${name[0].toUpperCase()}${name.slice(1)}`;
      return `${name} { ${MEDIA} }${mobile ? ` ${mobileName} { ${MEDIA} }` : ""}`;
    })
    .join("\n");
}

/**
 * Inline fragments for every block layout of a given ACF flexible content
 * context. GraphQL type names follow wpgraphql-acf 2.x:
 *   {FieldGroup}PageBlocks{Layout}Layout, e.g.
 *   PageBuilderPageBlocksPageHeaderLayout,
 *   ProjectDetailsPageBlocksColumnRowLayout
 */
function blockFragments(prefix, blocks, hasField = () => true) {
  const media = (...names) => mediaFields(hasField, ...names);
  const defs = {
    page_header: `
      ... on ${prefix}PageHeaderLayout {
        sectionTitle
        title
        titleBottom
        paragraph
        ctaText
        ctaLink
      }
    `,
    project_header: `
      ... on ${prefix}ProjectHeaderLayout {
        sectionTitle
        bigTitle
        paragraphHeader
        paragraph
      }
    `,
    paragraph: `
      ... on ${prefix}ParagraphLayout {
        content
      }
    `,
    section_line: `
      ... on ${prefix}SectionLineLayout {
        title
      }
    `,
    scrolling_title: `
      ... on ${prefix}ScrollingTitleLayout {
        text
      }
    `,
    column_row: `
      ... on ${prefix}ColumnRowLayout {
        ${
          hasField(`${prefix}ColumnRowLayout`, "glyphs")
            ? `glyphs {
          variant column x y width rotation flip mobileX mobileY mobileWidth hideOnMobile layer
          glyphMedia { ${MEDIA} }
        }`
            : ""
        }
        columns {
          columnType
          width
          mobileWidth
          ${media("media")}
          ${hasField(`${prefix}Columns`, "darkMedia") ? `darkMedia { ${MEDIA} }` : ""}
          text
          align
          ${hasField(`${prefix}Columns`, "textAlign") ? "textAlign" : ""}
          ctaText
          ctaUrl
          ctaIsExternal
        }
      }
    `,
    project_numbers: `
      ... on ${prefix}ProjectNumbersLayout {
        sectionTitle
        titleLeft
        titleRight
        numbers {
          number
          text
        }
      }
    `,
    accordion: `
      ... on ${prefix}AccordionLayout {
        title
        ${media("media")}
        items {
          question
          answer
        }
      }
    `,
    cta_section: `
      ... on ${prefix}CtaSectionLayout {
        title
        ctaText
        ctaLink
      }
    `,
    form_section: `
      ... on ${prefix}FormSectionLayout {
        title
        subtitle
        formName
        ctaText
        successTitle
        successMessage
        formFields {
          label
          name
          fieldType
          required
          width
          placeholder
          options
        }
      }
    `,

    // Page sections. No DatoCMS ancestor — these lift the formerly
    // hard-coded home / about / what-we-do sections into the page builder.
    home_hero: `
      ... on ${prefix}HomeHeroLayout {
        ${hasField(`${prefix}HomeHeroLayout`, "fullscreen") ? "fullscreen" : ""}
        media { ${MEDIA} }
        mobileMedia { ${MEDIA} }
      }
    `,
    home_who_we_are: `
      ... on ${prefix}HomeWhoWeAreLayout {
        sectionTitle
        body
      }
    `,
    home_what_we_do: `
      ... on ${prefix}HomeWhatWeDoLayout {
        ${hasField(`${prefix}HomeWhatWeDoLayout`, "glyphMedia") ? `glyphMedia { ${MEDIA} }` : ""}
        ${hasField(`${prefix}HomeWhatWeDoLayout`, "glyphHideOnMobile") ? "glyphMobilePosition glyphHideOnMobile" : ""}
        sectionTitle
        intro
        services {
          label
          link
          ${media("media")}
        }
      }
    `,
    home_what_weve_created: `
      ... on ${prefix}HomeWhatWeveCreatedLayout {
        sectionTitle
        ${
          hasField(`${prefix}HomeWhatWeveCreatedLayout`, "projectRows")
            ? `projectRows {
          projectSlug width alignment imageRatio glyphEnabled glyphPosition glyphWidth glyphRotation glyphFlip
          ${hasField(`${prefix}HomeWhatWeDoLayout`, "glyphHideOnMobile") ? "glyphMobilePosition glyphMobileWidth glyphHideOnMobile" : ""}
          glyphMedia { ${MEDIA} }
        }`
            : ""
        }
        ctaText
        ctaLink
      }
    `,
    how_we_do_it: `
      ... on ${prefix}HowWeDoItLayout {
        title
        ${hasField(`${prefix}HowWeDoItLayout`, "intro") ? "intro" : ""}
        cards {
          title
          textTop
          textBottom
        }
      }
    `,
    home_showreel: `
      ... on ${prefix}HomeShowreelLayout {
        textTop
        textBottom
        media { ${MEDIA} }
        mobileMedia { ${MEDIA} }
      }
    `,
    link_band: `
      ... on ${prefix}LinkBandLayout {
        title
        link
      }
    `,
    service_hero: `
      ... on ${prefix}ServiceHeroLayout {
        title
        headerText
        paragraph
        ctaText
        ctaLink
      }
    `,
    about_hero: `
      ... on ${prefix}AboutHeroLayout {
        brandText
        brandMobile
      }
    `,
    about_intro: `
      ... on ${prefix}AboutIntroLayout {
        sectionTitle
        scrollingText
        lead
        ctaText
        ctaLink
        ${media("imageA", "imageB", "imageWide")}
        body
      }
    `,
    offices: `
      ... on ${prefix}OfficesLayout {
        sectionTitle
        intro
        offices {
          title
          address
          ${media("media")}
        }
      }
    `,
    team: `
      ... on ${prefix}TeamLayout {
        sectionTitle
        members {
          name
          role
          ${media("media")}
        }
      }
    `,
    expertises: `
      ... on ${prefix}ExpertisesLayout {
        sectionTitle
        heading
        body
        ctaText
        ctaLink
      }
    `,
    service_teaser: `
      ... on ${prefix}ServiceTeaserLayout {
        sectionTitle
        fullServiceName
        serviceName
        serviceNameBottom
        paragraphs {
          text
        }
        ctaText
        ctaLink
        rows {
          columns {
            width
            ${media("media")}
          }
        }
        trailingText
        trailingCtaText
        trailingCtaLink
      }
    `,
  };
  return blocks
    .map((name) => {
      // Older live CMS installs do not yet expose these project block types.
      const optionalType = {
        section_line: "SectionLineLayout",
        cta_section: "CtaSectionLayout",
      }[name];
      if (
        prefix === "ProjectDetailsPageBlocks" &&
        optionalType &&
        !hasField(`${prefix}${optionalType}`)
      )
        return "";
      if (name === "team" && !hasField(`${prefix}TeamLayout`)) return "";
      return defs[name] ?? "";
    })
    .join("\n");
}

const pageBlocks = (hasField) =>
  blockFragments(
    "PageBuilderPageBlocks",
    [
      "page_header",
      "project_header",
      "cta_section",
      "form_section",
      "column_row",
      "project_numbers",
      "accordion",
      "paragraph",
      "section_line",
      "scrolling_title",
      "home_hero",
      "home_who_we_are",
      "home_what_we_do",
      "home_what_weve_created",
      "how_we_do_it",
      "home_showreel",
      "link_band",
      "service_hero",
      "about_hero",
      "about_intro",
      "offices",
      "team",
      "expertises",
      "service_teaser",
    ],
    hasField,
  );

// Per-record SEO, identical on every content type.
const SEO_FIELDS = /* GraphQL */ `
  seo {
    seoTitle
    seoDescription
    ogImage { ${MEDIA} }
    noindex
  }
`;

const projectBlocks = (hasField) =>
  blockFragments(
    "ProjectDetailsPageBlocks",
    [
      "project_header",
      "column_row",
      "project_numbers",
      "accordion",
      "paragraph",
      "section_line",
      "cta_section",
    ],
    hasField,
  );

const serviceBlocks = (hasField) =>
  blockFragments(
    "ServiceDetailsPageBlocks",
    ["section_line", "scrolling_title", "column_row"],
    hasField,
  );

const projectFields = (hasField) => /* GraphQL */ `
  id
  title
  slug
  featuredImage { ${MEDIA} }
  deliverables {
    nodes {
      databaseId
      name
    }
  }
  projectDetails {
    year
    featured
    featuredOrder
    cover { ${MEDIA} }
    mobileCover { ${MEDIA} }
    ${mediaFields(hasField, "featuredMedia")}
  }
`;

// ── Projects ──

export const allProjectsQuery = (hasField) => /* GraphQL */ `
  query GetProjects {
    projects(first: 100, where: { orderby: { field: DATE, order: ASC } }) {
      nodes {
        ${projectFields(hasField)}
      }
    }
  }
`;

export const projectQuery = (hasField) => /* GraphQL */ `
  query GetProject($slug: ID!) {
    project(id: $slug, idType: SLUG) {
      ${projectFields(hasField)}
      ${SEO_FIELDS}
      projectDetails {
        pageBlocks {
          __typename
          ${projectBlocks(hasField)}
        }
      }
    }
  }
`;

// ── Services ──

export const ALL_SERVICES_QUERY = /* GraphQL */ `
  query GetServices {
    services(first: 100) {
      nodes {
        id
        title
        slug
      }
    }
  }
`;

export const serviceQuery = (hasField) => /* GraphQL */ `
  query GetService($slug: ID!) {
    service(id: $slug, idType: SLUG) {
      id
      title
      slug
      ${SEO_FIELDS}
      serviceDetails {
        header {
          headerText
          paragraph
          ctaText
          ctaUrl
        }
        pageBlocks {
          __typename
          ${serviceBlocks(hasField)}
        }
      }
    }
  }
`;

// ── Pages ──

export const allPagesQuery = (hasField) => /* GraphQL */ `
  query GetPages {
    pages(first: 100) {
      nodes {
        id
        title
        slug
        ${SEO_FIELDS}
        pageBuilder {
          pageKey
          cover { ${MEDIA} }
          mobileCover { ${MEDIA} }
          pageBlocks {
            __typename
            ${pageBlocks(hasField)}
          }
        }
      }
    }
  }
`;

// ── Site settings ──

export const siteSettingsQuery = (hasField = () => true) => /* GraphQL */ `
  query GetSiteSettings {
    siteSettings {
      general {
        siteName
        logo { ${MEDIA} }
        logoAlt { ${MEDIA} }
        favicon { ${MEDIA} }
        seoTitleSuffix
        seoDefaultDescription
        seoDefaultOgImage { ${MEDIA} }
      }
      navigation {
        navLinks {
          label
          path
        }
        menuFooterLinks {
          label
          url
        }
      }
      footer {
        ${hasField("Footer", "footerFormEnabled") ? "footerFormEnabled" : ""}
        ${
          hasField("Footer", "footerForm")
            ? `footerForm {
          title subtitle formName ctaText successTitle successMessage
          formFields { label name fieldType required options placeholder width }
        }`
            : ""
        }
        footerLeadHead
        footerLeadBody
        footerOffices {
          city
          address
          phone
          phoneHref
        }
        footerEmail
        footerPhone
        footerSocialLinks {
          label
          url
        }
        footerLegalItems {
          label
          url
        }
        footerCtaTitle
        footerCtaText
        footerCtaLink
      }
      cookieBanner {
        cookieTitle
        cookieMessage
        cookieAccept
        cookieReject
        cookieMoreLabel
        privacyDocument {
          node {
            mediaItemUrl
          }
        }
      }
      notFound {
        notFoundTitle
        notFoundBody
        notFoundCtaText
        notFoundCtaLink
      }
      uiStrings {
        uiStrings {
          stringKey
          text
        }
      }
    }
  }
`;
