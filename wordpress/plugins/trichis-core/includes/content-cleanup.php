<?php
/**
 * ONE-TIME CONTENT CLEANUP — removes the previous agency's name and contact
 * address from the content that came over with the placeholder copy.
 *
 * Runs once (option flag), on any request, over post content/titles/
 * excerpts, post meta (ACF), ACF options and term descriptions. Serialized
 * values are unserialized, replaced and serialized again. Attachment files
 * and their meta are not touched. Remove this file once it has run.
 */

if (!defined('ABSPATH')) exit;

function trichis_cleanup_replace_string(string $s): string {
    $s = preg_replace('/\b9\s*\|\s*CA\b/u', 'Trichis', $s);
    $s = preg_replace('/(?<![\w\/.\-])9CA(?![\w\-.])/u', 'Trichis', $s);
    $s = preg_replace('/Nine Creative Agency/iu', 'Trichis', $s);
    $s = str_ireplace(['cu@nine.nl', 'info@9ca.nl'], 'info@trichis.nl', $s);
    $s = preg_replace('#https?://(www\.)?(9ca|nine)\.nl/?#i', 'https://www.trichis.nl/', $s);
    return $s;
}

function trichis_cleanup_replace_value($v) {
    if (is_string($v)) return trichis_cleanup_replace_string($v);
    if (is_array($v)) {
        foreach ($v as $k => $x) $v[$k] = trichis_cleanup_replace_value($x);
    }
    return $v;
}

// Returns the new raw DB value, or null when nothing changes.
function trichis_cleanup_raw(?string $raw): ?string {
    if ($raw === null || $raw === '') return null;
    if (is_serialized($raw)) {
        $data = @unserialize($raw, ['allowed_classes' => false]);
        if ($data === false && $raw !== 'b:0;') return null;
        $new = serialize(trichis_cleanup_replace_value($data));
    } else {
        $new = trichis_cleanup_replace_string($raw);
    }
    return $new === $raw ? null : $new;
}

add_action('init', function () {
    if (get_option('trichis_content_cleanup_v1')) return;
    if (!add_option('trichis_content_cleanup_v1', 'running', '', false)) return;

    global $wpdb;
    $like = "(%s LIKE '%%9|CA%%' OR %s LIKE '%%9 | CA%%' OR %s LIKE BINARY '%%9CA%%' OR %s LIKE '%%nine.nl%%' OR %s LIKE '%%9ca.nl%%' OR %s LIKE '%%Nine Creative%%')";
    $where = fn(string $col) => str_replace('%s', $col, $like);
    $count = 0;

    // Posts (not attachments)
    $rows = $wpdb->get_results("SELECT ID, post_title, post_content, post_excerpt FROM {$wpdb->posts}
        WHERE post_type <> 'attachment' AND (" . $where('post_title') . ' OR ' . $where('post_content') . ' OR ' . $where('post_excerpt') . ')');
    foreach ($rows as $r) {
        $data = [];
        foreach (['post_title', 'post_content', 'post_excerpt'] as $col) {
            $new = trichis_cleanup_raw($r->$col);
            if ($new !== null) $data[$col] = $new;
        }
        if ($data) { $wpdb->update($wpdb->posts, $data, ['ID' => $r->ID]); clean_post_cache($r->ID); $count++; }
    }

    // Post meta (not attachment files/metadata)
    $rows = $wpdb->get_results("SELECT meta_id, post_id, meta_value FROM {$wpdb->postmeta}
        WHERE meta_key NOT IN ('_wp_attached_file', '_wp_attachment_metadata') AND " . $where('meta_value'));
    foreach ($rows as $r) {
        $new = trichis_cleanup_raw($r->meta_value);
        if ($new !== null) { $wpdb->update($wpdb->postmeta, ['meta_value' => $new], ['meta_id' => $r->meta_id]); clean_post_cache($r->post_id); $count++; }
    }

    // Options (ACF options page, site title/tagline)
    $rows = $wpdb->get_results("SELECT option_id, option_name, option_value FROM {$wpdb->options}
        WHERE (option_name LIKE 'options\\_%' OR option_name LIKE '\\_options\\_%' OR option_name IN ('blogname', 'blogdescription')) AND " . $where('option_value'));
    foreach ($rows as $r) {
        $new = trichis_cleanup_raw($r->option_value);
        if ($new !== null) { $wpdb->update($wpdb->options, ['option_value' => $new], ['option_id' => $r->option_id]); $count++; }
    }

    // Term descriptions and term meta
    $rows = $wpdb->get_results("SELECT term_taxonomy_id, description FROM {$wpdb->term_taxonomy} WHERE " . $where('description'));
    foreach ($rows as $r) {
        $new = trichis_cleanup_raw($r->description);
        if ($new !== null) { $wpdb->update($wpdb->term_taxonomy, ['description' => $new], ['term_taxonomy_id' => $r->term_taxonomy_id]); $count++; }
    }
    $rows = $wpdb->get_results("SELECT meta_id, meta_value FROM {$wpdb->termmeta} WHERE " . $where('meta_value'));
    foreach ($rows as $r) {
        $new = trichis_cleanup_raw($r->meta_value);
        if ($new !== null) { $wpdb->update($wpdb->termmeta, ['meta_value' => $new], ['meta_id' => $r->meta_id]); $count++; }
    }

    wp_cache_flush();
    update_option('trichis_content_cleanup_v1', gmdate('c') . " rows={$count}", false);

    if ($count && function_exists('trichis_deploy_schedule')) {
        trichis_deploy_schedule('content cleanup');
    }
}, 20);
