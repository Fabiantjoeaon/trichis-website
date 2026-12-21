<?php
/**
 * EXTERNAL VIDEO — a Vimeo or YouTube link on a video in the media library.
 *
 * The site plays short muted loops from the media library. When the full
 * version lives on Vimeo or YouTube, editors paste its link on that video
 * (Media → the video → "Volledige video (Vimeo/YouTube)"). Wherever the loop
 * is shown, the site then offers "Speel video" on hover, which opens the full
 * video in a player on top of the page. The button text is a UI string
 * (Site Settings → UI Strings, key `video.play`).
 */

if (!defined('ABSPATH')) exit;

const TRICHIS_EXTERNAL_VIDEO_META = 'trichis_external_video';

/** Normalised https URL when it is a Vimeo or YouTube link, otherwise ''. */
function trichis_external_video_url($value): string {
    $url = esc_url_raw(trim((string) $value), ['http', 'https']);
    if (!$url) return '';
    $host = strtolower((string) wp_parse_url($url, PHP_URL_HOST));
    $host = preg_replace('/^(www\.|m\.)/', '', $host);
    $allowed = ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'vimeo.com', 'player.vimeo.com'];
    return in_array($host, $allowed, true) ? $url : '';
}

// Field in the media library (edit screen and media modal), videos only.
add_filter('attachment_fields_to_edit', function ($fields, $post) {
    if (!str_starts_with((string) $post->post_mime_type, 'video/')) return $fields;
    $fields[TRICHIS_EXTERNAL_VIDEO_META] = [
        'label' => 'Volledige video (Vimeo/YouTube)',
        'input' => 'text',
        'value' => (string) get_post_meta($post->ID, TRICHIS_EXTERNAL_VIDEO_META, true),
        'helps' => 'Optioneel. Link naar de volledige video. Op de site verschijnt dan "Speel video" op deze video.',
    ];
    return $fields;
}, 10, 2);

add_filter('attachment_fields_to_save', function ($post, $attachment) {
    if (!array_key_exists(TRICHIS_EXTERNAL_VIDEO_META, (array) $attachment)) return $post;
    $raw = (string) $attachment[TRICHIS_EXTERNAL_VIDEO_META];
    $url = trichis_external_video_url($raw);
    if ($url) {
        update_post_meta($post['ID'], TRICHIS_EXTERNAL_VIDEO_META, $url);
    } else {
        delete_post_meta($post['ID'], TRICHIS_EXTERNAL_VIDEO_META);
        if (trim($raw) !== '') {
            $post['errors'][TRICHIS_EXTERNAL_VIDEO_META]['errors'][] = 'Alleen links naar Vimeo of YouTube.';
        }
    }
    return $post;
}, 10, 2);

// A changed link changes the site, so rebuild like any other content edit.
add_action('updated_post_meta', 'trichis_external_video_changed', 10, 3);
add_action('added_post_meta', 'trichis_external_video_changed', 10, 3);
add_action('deleted_post_meta', 'trichis_external_video_changed', 10, 3);
function trichis_external_video_changed($meta_id, $object_id, $meta_key) {
    if ($meta_key === TRICHIS_EXTERNAL_VIDEO_META && function_exists('trichis_deploy_schedule')) {
        trichis_deploy_schedule('external video link updated');
    }
}

add_action('graphql_register_types', function () {
    if (!function_exists('register_graphql_field')) return;
    register_graphql_field('MediaItem', 'externalVideoUrl', [
        'type'        => 'String',
        'description' => 'Vimeo/YouTube link to the full version of this video.',
        'resolve'     => function ($media) {
            $id = $media->databaseId ?? ($media->ID ?? 0);
            $url = $id ? trichis_external_video_url(get_post_meta($id, TRICHIS_EXTERNAL_VIDEO_META, true)) : '';
            return $url ?: null;
        },
    ]);
});

// Default button and loading copy, added once to Site Settings → UI Strings
// (editors change the text there afterwards).
add_action('acf/init', function () {
    if (get_option('trichis_video_ui_strings_v1') || !function_exists('get_field')) return;
    if (!add_option('trichis_video_ui_strings_v1', 'running', '', false)) return;

    $rows = get_field('ui_strings', 'option');
    $rows = is_array($rows) ? $rows : [];
    $have = array_map(fn($r) => (string) ($r['string_key'] ?? ''), $rows);
    $add  = [
        'video.play'    => 'Speel video',
        'video.loading' => 'Video laden',
    ];
    foreach ($add as $key => $text) {
        if (!in_array($key, $have, true)) $rows[] = ['string_key' => $key, 'text' => $text];
    }
    update_field('field_ui_strings', $rows, 'option');
    update_option('trichis_video_ui_strings_v1', gmdate('c'), false);
}, 40);
