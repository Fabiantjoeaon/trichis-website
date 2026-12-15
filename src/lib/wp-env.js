export const LIVE_WP_GRAPHQL_URL = "https://www.trichis.nl/wp/graphql";

/**
 * Resolve which WordPress GraphQL endpoint to use.
 *
 * PUBLIC_WP_SOURCE:
 *   - live     → the live CMS on www.trichis.nl/wp (also: prod, production)
 *   - local    → the Local site (trichis.local)
 *   - flywheel → the old Flywheel install (also: remote, staging)
 */
export function resolveWpSource(env = {}) {
  const source = String(env.PUBLIC_WP_SOURCE || "live").trim().toLowerCase();
  if (["flywheel", "remote", "staging"].includes(source)) return "flywheel";
  if (source === "local") return "local";
  return "live";
}

export function resolveWpGraphqlUrl(env = {}) {
  const source = resolveWpSource(env);
  if (source === "flywheel") {
    return env.PUBLIC_WP_GRAPHQL_URL_FLYWHEEL || env.PUBLIC_WP_GRAPHQL_URL || null;
  }
  if (source === "local") {
    return env.PUBLIC_WP_GRAPHQL_URL_LOCAL || env.PUBLIC_WP_GRAPHQL_URL || null;
  }
  return env.PUBLIC_WP_GRAPHQL_URL_LIVE || env.PUBLIC_WP_GRAPHQL_URL || LIVE_WP_GRAPHQL_URL;
}

/** Origin of the active WordPress host, e.g. https://trichis.flywheelsites.com */
export function resolveWpOrigin(env = {}) {
  const graphql = resolveWpGraphqlUrl(env);
  if (!graphql) return null;
  try {
    return new URL(graphql).origin;
  } catch {
    return null;
  }
}
