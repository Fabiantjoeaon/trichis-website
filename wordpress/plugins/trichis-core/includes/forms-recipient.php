<?php
/**
 * FORM NOTIFICATIONS — one recipient for every form on the site.
 *
 * Editors set the address once under Instellingen > Algemeen > "Ontvanger
 * formulieren". On every submission to /wp-json/trichis/v1/forms/{key}:
 *  - mail that Advanced Forms sends for the form goes to that address
 *    (mail addressed to the visitor themselves, such as a confirmation, is
 *    left alone);
 *  - if the form has no notification of its own, a notification with all
 *    submitted fields is sent to that address, with the visitor's email
 *    address as Reply-To and a link to the entry in wp-admin.
 */

if (!defined('ABSPATH')) exit;

const TRICHIS_FORMS_RECIPIENT_OPTION  = 'trichis_forms_recipient';
const TRICHIS_FORMS_RECIPIENT_DEFAULT = 'info@trichis.nl';

$GLOBALS['trichis_form_entries']   = [];
$GLOBALS['trichis_form_mail_sent'] = false;

// Field under Instellingen > Algemeen
add_action('admin_init', function () {
    register_setting('general', TRICHIS_FORMS_RECIPIENT_OPTION, [
        'type'              => 'string',
        'sanitize_callback' => 'sanitize_email',
        'default'           => TRICHIS_FORMS_RECIPIENT_DEFAULT,
    ]);
    add_settings_field(TRICHIS_FORMS_RECIPIENT_OPTION, 'Ontvanger formulieren', function () {
        $value = get_option(TRICHIS_FORMS_RECIPIENT_OPTION, TRICHIS_FORMS_RECIPIENT_DEFAULT);
        echo '<input type="email" name="' . esc_attr(TRICHIS_FORMS_RECIPIENT_OPTION) . '" id="' . esc_attr(TRICHIS_FORMS_RECIPIENT_OPTION) . '" value="' . esc_attr($value) . '" class="regular-text">';
        echo '<p class="description">Bij elke formulierinzending op de website wordt een melding naar dit adres gestuurd.</p>';
    }, 'general');
});

function trichis_forms_recipient(): string {
    $r = (string) get_option(TRICHIS_FORMS_RECIPIENT_OPTION, TRICHIS_FORMS_RECIPIENT_DEFAULT);
    return is_email($r) ? $r : '';
}

function trichis_is_form_request(): bool {
    $route = $_GET['rest_route'] ?? '';
    if (!$route && isset($GLOBALS['wp']) && !empty($GLOBALS['wp']->query_vars['rest_route'])) {
        $route = $GLOBALS['wp']->query_vars['rest_route'];
    }
    $uri = $_SERVER['REQUEST_URI'] ?? '';
    return ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST'
        && (strpos((string) $route, '/trichis/v1/forms') === 0 || strpos($uri, '/trichis/v1/forms') !== false);
}

// Form mail goes to the configured recipient, except mail to the visitor.
add_filter('wp_mail', function ($args) {
    if (!trichis_is_form_request() || !($recipient = trichis_forms_recipient())) {
        return $args;
    }
    $raw = (string) file_get_contents('php://input');
    preg_match_all('/[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}/i', $raw, $m);
    $visitor = array_map('strtolower', $m[0] ?? []);

    $to = is_array($args['to']) ? $args['to'] : explode(',', (string) $args['to']);
    $to = array_filter(array_map('trim', $to));

    if (!($to && !array_diff(array_map('strtolower', $to), $visitor))) {
        $args['to'] = $recipient;
        $GLOBALS['trichis_form_mail_sent'] = true;
    }
    return $args;
});

// Remember entries created during this request.
add_action('save_post_af_entry', function ($post_id, $post, $update) {
    if (trichis_is_form_request() && !wp_is_post_revision($post_id)) {
        $GLOBALS['trichis_form_entries'][$post_id] = true;
    }
}, 10, 3);

function trichis_value_to_text($v): string {
    if (is_array($v)) {
        $parts = [];
        foreach ($v as $x) {
            $parts[] = is_scalar($x) ? (string) $x : wp_json_encode($x);
        }
        return implode(', ', $parts);
    }
    if (is_bool($v)) {
        return $v ? 'Ja' : 'Nee';
    }
    return is_scalar($v) ? (string) $v : (string) wp_json_encode($v);
}

function trichis_send_entry_mail(int $entry_id, string $recipient): void {
    $form_key = get_post_meta($entry_id, 'entry_form', true);
    $title    = $form_key ?: 'Formulier';
    if ($form_key) {
        $forms = get_posts([
            'post_type'   => 'af_form',
            'meta_key'    => 'form_key',
            'meta_value'  => $form_key,
            'numberposts' => 1,
            'post_status' => 'any',
        ]);
        if ($forms) {
            $title = get_the_title($forms[0]);
        }
    }

    $lines = [];
    $reply = '';
    $objs  = function_exists('get_field_objects') ? get_field_objects($entry_id) : false;
    $seen  = [];
    if ($objs) {
        foreach ($objs as $f) {
            $seen[$f['name']] = true;
            $text = trim(trichis_value_to_text($f['value']));
            if ($text === '') continue;
            $lines[] = ($f['label'] ?: $f['name']) . ': ' . $text;
            if (!$reply && is_email($text)) $reply = $text;
        }
    }
    // Values without an ACF field (fields the form block sends that the
    // Advanced Forms field group does not define).
    foreach (get_post_meta($entry_id) as $k => $vals) {
        if ($k[0] === '_' || $k === 'entry_form' || isset($seen[$k])) continue;
        $text = trim(trichis_value_to_text(maybe_unserialize($vals[0])));
        if ($text === '') continue;
        $lines[] = $k . ': ' . $text;
        if (!$reply && is_email($text)) $reply = $text;
    }

    $host  = wp_parse_url(home_url(), PHP_URL_HOST);
    $body  = 'Nieuwe inzending via ' . $host . "\n\n";
    $body .= "Formulier: {$title}\n";
    $body .= 'Datum: ' . wp_date('j F Y, H:i') . "\n\n";
    $body .= $lines ? implode("\n", $lines) : '(geen velden gevonden)';
    $body .= "\n\nBekijk de inzending: " . admin_url('post.php?post=' . $entry_id . '&action=edit') . "\n";

    $headers = ['From: Trichis website <noreply@trichis.nl>'];
    if ($reply) {
        $headers[] = 'Reply-To: ' . $reply;
    }

    wp_mail($recipient, 'Nieuwe inzending: ' . $title, $body, $headers);
}

// End of request: send a notification if the form did not send one itself.
add_action('shutdown', function () {
    if (empty($GLOBALS['trichis_form_entries']) || !empty($GLOBALS['trichis_form_mail_sent'])) {
        return;
    }
    $recipient = trichis_forms_recipient();
    if (!$recipient) return;
    foreach (array_keys($GLOBALS['trichis_form_entries']) as $entry_id) {
        trichis_send_entry_mail((int) $entry_id, $recipient);
    }
});
