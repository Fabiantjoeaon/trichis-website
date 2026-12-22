<?php
/**
 * Pull deploy: installs the static Astro build from the `deploy` branch on
 * GitHub into the web root (the folder above WordPress, e.g. httpdocs).
 *
 * Flow: content saved → deploy.php fires a repository_dispatch → GitHub
 * Actions builds and pushes to `deploy` → the workflow POSTs to
 * /wp-json/trichis/v1/pull-deploy → this module downloads that branch with
 * TRICHIS_GITHUB_TOKEN and syncs it into the web root.
 *
 * The endpoint needs no secret: it only ever installs what is on the
 * `deploy` branch of TRICHIS_GITHUB_REPO, fetched with our own token, and is
 * rate limited. Calling it can at worst trigger a redundant check.
 *
 * Config (wp-config.php):
 *  - TRICHIS_GITHUB_REPO, TRICHIS_GITHUB_TOKEN (shared with deploy.php)
 *  - TRICHIS_DEPLOY_BRANCH  optional, default "deploy"
 *  - TRICHIS_DEPLOY_DOCROOT optional, default: the folder above ABSPATH
 *
 * Files are copied first, then files from the previous deploy that are no
 * longer in the build are removed. The WordPress folder and a few protected
 * names are never touched.
 */

if (!defined('ABSPATH')) exit;

const TRICHIS_PULL_STATUS_OPTION = 'trichis_pull_deploy_status';
const TRICHIS_PULL_SHA_OPTION    = 'trichis_pull_deploy_sha';
const TRICHIS_PULL_LOCK          = 'trichis_pull_deploy_lock';

function trichis_pull_branch() {
    return trim(trichis_deploy_env('TRICHIS_DEPLOY_BRANCH')) ?: 'deploy';
}

function trichis_pull_docroot() {
    $root = trim(trichis_deploy_env('TRICHIS_DEPLOY_DOCROOT')) ?: dirname(untrailingslashit(ABSPATH));
    return untrailingslashit($root);
}

/** Work folder next to the web root (not public). */
function trichis_pull_workdir() {
    return dirname(trichis_pull_docroot()) . '/deploy-work';
}

/** Top-level names in the web root that a deploy must never write or delete. */
function trichis_pull_protected() {
    $wp_dir = basename(untrailingslashit(ABSPATH));
    return [$wp_dir, '.well-known', '.claude', 'cgi-bin', 'plesk-stat'];
}

function trichis_pull_github($path, $args = []) {
    return wp_remote_get('https://api.github.com/repos/' . trichis_deploy_github_repo() . $path, $args + [
        'timeout' => 30,
        'headers' => [
            'Accept'               => 'application/vnd.github+json',
            'Authorization'        => 'Bearer ' . trim(trichis_deploy_env('TRICHIS_GITHUB_TOKEN')),
            'X-GitHub-Api-Version' => '2022-11-28',
            'User-Agent'           => 'trichis-core',
        ],
    ]);
}

function trichis_pull_set_status($ok, $message, $sha = '') {
    update_option(TRICHIS_PULL_STATUS_OPTION, [
        'time'    => time(),
        'ok'      => (bool) $ok,
        'message' => $message,
        'sha'     => $sha,
    ], false);
}

function trichis_pull_rrmdir($dir) {
    if (!is_dir($dir) || is_link($dir)) { @unlink($dir); return; }
    foreach (scandir($dir) as $f) {
        if ($f === '.' || $f === '..') continue;
        trichis_pull_rrmdir($dir . '/' . $f);
    }
    @rmdir($dir);
}

/** Relative file list of a folder. */
function trichis_pull_list($dir, $prefix = '') {
    $out = [];
    foreach (scandir($dir) as $f) {
        if ($f === '.' || $f === '..') continue;
        $full = $dir . '/' . $f;
        $rel  = $prefix === '' ? $f : $prefix . '/' . $f;
        if (is_dir($full) && !is_link($full)) {
            $out = array_merge($out, trichis_pull_list($full, $rel));
        } elseif (is_file($full)) {
            $out[] = $rel;
        }
    }
    return $out;
}

/**
 * Create a folder (and missing parents) readable by the web server.
 * wp_mkdir_p copies the docroot's 0750 mode, and the web server is not in the
 * folder's group, so new page folders answered 403 Forbidden.
 */
function trichis_pull_mkdir($dir, $docroot) {
    $missing = [];
    for ($d = $dir; $d !== $docroot && strpos($d, $docroot . '/') === 0 && !is_dir($d); $d = dirname($d)) {
        $missing[] = $d;
    }
    wp_mkdir_p($dir);
    foreach ($missing as $d) @chmod($d, 0755);
}

function trichis_pull_is_protected($rel) {
    $top = explode('/', $rel, 2)[0];
    return in_array($top, trichis_pull_protected(), true) || strpos($rel, '..') !== false;
}

/**
 * Install the latest `deploy` build. Returns [ok, message].
 * $force skips the "already deployed" check.
 */
function trichis_pull_deploy($force = false) {
    if (!trichis_deploy_github_enabled()) {
        return [false, 'TRICHIS_GITHUB_REPO / TRICHIS_GITHUB_TOKEN not set in wp-config.php.'];
    }
    if (!class_exists('ZipArchive')) {
        return [false, 'PHP ZipArchive is not available on this server.'];
    }
    if (get_transient(TRICHIS_PULL_LOCK)) {
        return [false, 'A deploy is already running, try again in a minute.'];
    }
    set_transient(TRICHIS_PULL_LOCK, 1, 5 * MINUTE_IN_SECONDS);
    @set_time_limit(300);

    try {
        $branch = trichis_pull_branch();
        $res = trichis_pull_github('/commits/' . rawurlencode($branch));
        $code = wp_remote_retrieve_response_code($res);
        if (is_wp_error($res) || $code !== 200) {
            $msg = is_wp_error($res) ? $res->get_error_message() : 'GitHub answered ' . $code;
            trichis_pull_set_status(false, 'Could not read branch ' . $branch . ': ' . $msg);
            return [false, $msg];
        }
        $sha = (string) (json_decode(wp_remote_retrieve_body($res), true)['sha'] ?? '');
        if (!$sha) {
            trichis_pull_set_status(false, 'No commit found on ' . $branch);
            return [false, 'No commit on ' . $branch];
        }
        if (!$force && $sha === get_option(TRICHIS_PULL_SHA_OPTION)) {
            return [true, 'Already up to date (' . substr($sha, 0, 7) . ').'];
        }

        $work = trichis_pull_workdir();
        trichis_pull_rrmdir($work . '/incoming');
        wp_mkdir_p($work . '/incoming');
        $zip_file = $work . '/build.zip';
        @unlink($zip_file);

        $res = trichis_pull_github('/zipball/' . rawurlencode($sha), [
            'timeout'  => 180,
            'stream'   => true,
            'filename' => $zip_file,
        ]);
        $code = wp_remote_retrieve_response_code($res);
        if (is_wp_error($res) || $code !== 200 || !filesize($zip_file)) {
            $msg = is_wp_error($res) ? $res->get_error_message() : 'download answered ' . $code;
            trichis_pull_set_status(false, 'Download failed: ' . $msg, $sha);
            return [false, $msg];
        }

        $zip = new ZipArchive();
        if ($zip->open($zip_file) !== true || !$zip->extractTo($work . '/incoming')) {
            trichis_pull_set_status(false, 'Could not unzip the build.', $sha);
            return [false, 'unzip failed'];
        }
        $zip->close();
        @unlink($zip_file);

        // GitHub zipballs contain one top folder (owner-repo-sha).
        $dirs = array_values(array_diff(scandir($work . '/incoming'), ['.', '..']));
        $src  = count($dirs) === 1 && is_dir($work . '/incoming/' . $dirs[0]) ? $work . '/incoming/' . $dirs[0] : $work . '/incoming';
        if (!is_file($src . '/index.html')) {
            trichis_pull_set_status(false, 'Build has no index.html, nothing installed.', $sha);
            return [false, 'no index.html in build'];
        }

        $docroot = trichis_pull_docroot();
        $files   = array_values(array_filter(trichis_pull_list($src), fn($f) => !trichis_pull_is_protected($f)));

        // 1. Copy the new build over the web root.
        foreach ($files as $rel) {
            $to = $docroot . '/' . $rel;
            trichis_pull_mkdir(dirname($to), $docroot);
            if (!@copy($src . '/' . $rel, $to)) {
                trichis_pull_set_status(false, 'Could not write ' . $rel, $sha);
                return [false, 'copy failed: ' . $rel];
            }
            @chmod($to, 0644);
        }

        // 2. Remove files of the previous deploy that are gone from this build.
        $manifest_file = $work . '/manifest.json';
        $previous = is_file($manifest_file) ? (array) json_decode((string) file_get_contents($manifest_file), true) : [];
        $removed  = 0;
        foreach (array_diff($previous, $files) as $rel) {
            if (trichis_pull_is_protected($rel)) continue;
            // Scripts and styles have a content hash in their name, so old and
            // new ones live side by side. Keep replaced ones for two weeks:
            // visitors with the previous page still open (or a restored phone
            // tab) keep a working site. Every deploy rewrites the files it
            // contains, so the file time is the last deploy that used it.
            $age = time() - (int) @filemtime($docroot . '/' . $rel);
            if (strpos($rel, '_astro/') === 0 && $age < 14 * DAY_IN_SECONDS) {
                $files[] = $rel;
                continue;
            }
            if (@unlink($docroot . '/' . $rel)) $removed++;
            // Tidy up folders that became empty.
            $dir = dirname($docroot . '/' . $rel);
            while ($dir !== $docroot && strpos($dir, $docroot . '/') === 0 && @rmdir($dir)) {
                $dir = dirname($dir);
            }
        }
        file_put_contents($manifest_file, wp_json_encode($files));
        trichis_pull_rrmdir($work . '/incoming');

        update_option(TRICHIS_PULL_SHA_OPTION, $sha, false);
        $msg = sprintf('Installed %s: %d files, %d old files removed.', substr($sha, 0, 7), count($files), $removed);
        trichis_pull_set_status(true, $msg, $sha);
        return [true, $msg];
    } finally {
        delete_transient(TRICHIS_PULL_LOCK);
    }
}

// POST /wp-json/trichis/v1/pull-deploy (called by the GitHub workflow).
add_action('rest_api_init', function () {
    register_rest_route('trichis/v1', '/pull-deploy', [
        'methods'             => WP_REST_Server::CREATABLE,
        'permission_callback' => '__return_true',
        'callback'            => function () {
            [$ok, $message] = trichis_pull_deploy(false);
            return new WP_REST_Response(['ok' => $ok, 'message' => $message], $ok ? 200 : 500);
        },
    ]);
});

// Admin: "Install latest build" button on the Deploy page.
add_action('admin_post_trichis_pull_now', function () {
    if (!current_user_can('manage_options')) wp_die('Unauthorized');
    check_admin_referer('trichis_pull_now');
    [$ok] = trichis_pull_deploy(true);
    wp_safe_redirect(add_query_arg('trichis_pull', $ok ? 'ok' : 'fail', admin_url('admin.php?page=trichis-deploy')));
    exit;
});

function trichis_pull_render_status() {
    if (!trichis_deploy_github_enabled()) return;
    $status = get_option(TRICHIS_PULL_STATUS_OPTION);
    $notice = $_GET['trichis_pull'] ?? '';
    ?>
    <hr>
    <h2>Live site</h2>
    <p>After each GitHub build, the server installs the <code><?php echo esc_html(trichis_pull_branch()); ?></code>
       branch into <code><?php echo esc_html(trichis_pull_docroot()); ?></code>.</p>
    <?php if ($notice === 'ok'): ?>
        <div class="notice notice-success is-dismissible"><p>Latest build installed.</p></div>
    <?php elseif ($notice === 'fail'): ?>
        <div class="notice notice-error is-dismissible"><p>Installing the build failed, see the status below.</p></div>
    <?php endif; ?>
    <?php if (is_array($status) && !empty($status['time'])): ?>
        <p><strong>Last install:</strong>
            <?php echo esc_html(wp_date('j M Y H:i', $status['time'])); ?>
            — <?php echo $status['ok'] ? 'success' : 'failed'; ?>:
            <?php echo esc_html($status['message']); ?></p>
    <?php endif; ?>
    <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
        <input type="hidden" name="action" value="trichis_pull_now">
        <?php wp_nonce_field('trichis_pull_now'); ?>
        <?php submit_button('Install latest build now', 'secondary', 'submit', false); ?>
    </form>
    <?php
}
