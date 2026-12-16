<?php
/**
 * Service fields. Mirrors the DatoCMS Service model: header group (big hero
 * text, paragraph, CTA) plus modular content blocks.
 */

if (!defined('ABSPATH')) exit;

add_action('acf/init', function () {
    acf_add_local_field_group([
        'key'    => 'group_service_details',
        'title'  => 'Service',
        'fields' => [
            [
                'key'        => 'field_service_header',
                'label'      => 'Header',
                'name'       => 'header',
                'type'       => 'group',
                'layout'     => 'block',
                'sub_fields' => [
                    [
                        'key'   => 'field_service_header_text',
                        'label' => 'Header text',
                        'name'  => 'header_text',
                        'type'  => 'textarea',
                        'rows'  => 2,
                    ],
                    [
                        'key'          => 'field_service_header_paragraph',
                        'label'        => 'Paragraph',
                        'name'         => 'paragraph',
                        'type'         => 'wysiwyg',
                        'tabs'         => 'all',
                        'toolbar'      => 'basic',
                        'media_upload' => 0,
                        'instructions' => 'Shown below the header text, above the CTA. Bold text and line breaks (Shift+Enter) are supported.',
                    ],
                    [
                        'key'     => 'field_service_header_cta_text',
                        'label'   => 'CTA text',
                        'name'    => 'cta_text',
                        'type'    => 'text',
                        'wrapper' => ['width' => '50'],
                    ],
                    [
                        'key'     => 'field_service_header_cta_url',
                        'label'   => 'CTA URL',
                        'name'    => 'cta_url',
                        'type'    => 'text',
                        'wrapper' => ['width' => '50'],
                    ],
                ],
            ],
            trichis_page_blocks_field('service', trichis_blocks_for_context('service')),
        ],
        'location' => [[
            ['param' => 'post_type', 'operator' => '==', 'value' => 'service'],
        ]],
        'show_in_graphql'    => 1,
        'graphql_field_name' => 'serviceDetails',
    ]);
});


// One-time conversion: the header paragraph used to be a plain textarea with
// **bold** lines. It is a WYSIWYG field now, so turn existing values into the
// same HTML the frontend rendered from them (bold-only lines stay headings).
add_action('acf/init', function () {
    if (get_option('trichis_service_paragraph_html_v1')) return;
    $ids = get_posts(['post_type' => 'service', 'post_status' => 'any', 'numberposts' => -1, 'fields' => 'ids']);
    foreach ($ids as $id) {
        $text = (string) get_post_meta($id, 'header_paragraph', true);
        if (trim($text) === '' || strpos($text, '<') !== false) continue;
        $html = '';
        foreach (preg_split('/\r?\n/', $text) as $line) {
            $line = trim($line);
            if (strlen($line) < 2) continue;
            $line = esc_html($line);
            $html .= str_contains($line, '**')
                ? '<p><strong>' . str_replace('**', '', $line) . '</strong></p>'
                : '<p>' . $line . '</p>';
        }
        update_post_meta($id, 'header_paragraph', $html);
    }
    update_option('trichis_service_paragraph_html_v1', 1, false);
}, 30);
