<?php
/**
 * Plugin Name: Trichis Core
 * Description: Content model for the Trichis headless site: post types, taxonomies, the shared block library, ACF field groups, site settings, admin menu, the forms REST adapter with one notification recipient, headless redirects and the seeder.
 * Version: 1.0.0
 */

if (!defined('ABSPATH')) exit;

define('TRICHIS_CORE_DIR', __DIR__);

require_once TRICHIS_CORE_DIR . '/includes/post-types.php';
require_once TRICHIS_CORE_DIR . '/includes/taxonomies.php';
require_once TRICHIS_CORE_DIR . '/includes/media-fields.php';
require_once TRICHIS_CORE_DIR . '/includes/blocks.php';
require_once TRICHIS_CORE_DIR . '/includes/field-groups/page.php';
require_once TRICHIS_CORE_DIR . '/includes/field-groups/project.php';
require_once TRICHIS_CORE_DIR . '/includes/field-groups/service.php';
require_once TRICHIS_CORE_DIR . '/includes/field-groups/seo.php';
require_once TRICHIS_CORE_DIR . '/includes/options.php';
require_once TRICHIS_CORE_DIR . '/includes/admin-menu.php';
require_once TRICHIS_CORE_DIR . '/includes/rest-forms.php';
require_once TRICHIS_CORE_DIR . '/includes/forms-recipient.php';
require_once TRICHIS_CORE_DIR . '/includes/headless.php';
require_once TRICHIS_CORE_DIR . '/includes/media-replace.php';
require_once TRICHIS_CORE_DIR . '/includes/external-video.php';
require_once TRICHIS_CORE_DIR . '/includes/content-cleanup.php';
require_once TRICHIS_CORE_DIR . '/includes/deploy.php';
require_once TRICHIS_CORE_DIR . '/includes/pull-deploy.php';

if (defined('WP_CLI') && WP_CLI) {
    require_once TRICHIS_CORE_DIR . '/includes/cli/seed.php';
    require_once TRICHIS_CORE_DIR . '/includes/cli/home-design.php';
    require_once TRICHIS_CORE_DIR . '/includes/cli/home-artwork.php';
}
