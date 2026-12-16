<?php
/**
 * HEADLESS — WordPress only serves the admin, GraphQL and the REST API.
 *
 * The public site is the static Astro build at the site root. WordPress' own
 * theme pages (/wp/, /wp/project/…, /wp/author/…, feeds) and its XML sitemap
 * would otherwise be indexed next to it, so:
 *  - the core sitemap (/wp/wp-sitemap.xml) is switched off; the site's own
 *    sitemap is /sitemap.xml, generated with every build;
 *  - every theme request is sent with a 301 to the matching page of the site.
 */

if (!defined('ABSPATH')) exit;

add_filter('wp_sitemaps_enabled', '__return_false');

// Address of the static site: the WordPress home without the /wp directory.
function trichis_site_url(string $path = '/'): string {
    $home = rtrim(home_url(), '/');
    $base = preg_replace('#/wp$#', '', $home);
    return $base . '/' . ltrim($path, '/');
}

// Where a WordPress object lives on the static site.
function trichis_site_path_for_post(?WP_Post $post): string {
    if (!$post) return '/';
    switch ($post->post_type) {
        case 'project':
            return '/project/' . $post->post_name . '/';
        case 'service':
            return '/service/' . $post->post_name . '/';
        case 'page':
            $key = function_exists('get_field') ? get_field('page_key', $post->ID) : '';
            return $key === 'home' ? '/' : '/' . $post->post_name . '/';
    }
    return '/';
}

add_action('template_redirect', function () {
    if (is_admin() || wp_doing_ajax() || (defined('REST_REQUEST') && REST_REQUEST)) return;
    if (function_exists('is_graphql_http_request') && is_graphql_http_request()) return;
    // Editors previewing a draft keep the WordPress preview.
    if (is_preview() && is_user_logged_in()) return;

    $path = '/';
    if (is_singular()) {
        $obj = get_queried_object();
        if ($obj instanceof WP_Post && $obj->post_status === 'publish') {
            $path = trichis_site_path_for_post($obj);
        }
    }

    wp_redirect(trichis_site_url($path), 301, 'Trichis');
    exit;
}, 0);
