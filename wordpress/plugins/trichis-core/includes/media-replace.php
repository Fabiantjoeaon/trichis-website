<?php
/**
 * MEDIA REPLACE — swap files in the media library in bulk.
 *
 * Media → "Bestanden vervangen": drop any number of new files at once. Each
 * file replaces the existing media item with the same name (extension may
 * differ, so `header.webm` can be replaced by `header.mp4`). The media item
 * keeps its ID, so every block, project and page that uses it shows the new
 * file without being edited. When the batch is done a new site build starts.
 *
 * The new file always gets a fresh URL (WordPress adds -1, -2 … when the
 * name is taken), so browsers never keep showing a cached old version.
 */

if (!defined('ABSPATH')) exit;

const TRICHIS_REPLACE_ACTION = 'trichis_replace_media';
const TRICHIS_REPLACE_DONE   = 'trichis_replace_media_done';

add_action('admin_menu', function () {
    add_media_page(
        'Bestanden vervangen',
        'Bestanden vervangen',
        'upload_files',
        'trichis-replace-media',
        'trichis_replace_media_page'
    );
});

/** Lower-case file name without extension: the key files are matched on. */
function trichis_replace_stem(string $filename): string {
    $base = wp_basename($filename);
    $dot  = strrpos($base, '.');
    return strtolower($dot === false ? $base : substr($base, 0, $dot));
}

/** Attachments whose current file has this stem (any extension, any month). */
function trichis_replace_find(string $stem): array {
    global $wpdb;
    $like = '%' . $wpdb->esc_like('/' . $stem . '.') . '%';
    $rows = $wpdb->get_results($wpdb->prepare(
        "SELECT post_id, meta_value FROM {$wpdb->postmeta}
         WHERE meta_key = '_wp_attached_file' AND (meta_value LIKE %s OR meta_value LIKE %s)",
        $like,
        $wpdb->esc_like($stem . '.') . '%'
    ));
    $ids = [];
    foreach ($rows as $row) {
        if (trichis_replace_stem($row->meta_value) === $stem && get_post_type($row->post_id) === 'attachment') {
            $ids[] = (int) $row->post_id;
        }
    }
    return array_values(array_unique($ids));
}

function trichis_replace_media_page() {
    if (!current_user_can('upload_files')) return;
    $max = wp_max_upload_size();
    ?>
    <div class="wrap">
        <h1>Bestanden vervangen</h1>
        <p style="max-width:720px">
            Sleep nieuwe versies van bestaande bestanden hierheen, zoveel als je wilt tegelijk.
            Elk bestand vervangt het bestand in de mediabibliotheek met <strong>dezelfde naam</strong>
            (de extensie mag verschillen, dus <code>header.webm</code> kan worden vervangen door <code>header.mp4</code>).
            Overal waar het bestand op de site staat, komt de nieuwe versie. Als alles klaar is, wordt de website opnieuw gebouwd.
        </p>
        <p style="color:#646970">Maximaal <?php echo esc_html(size_format($max)); ?> per bestand.</p>

        <label id="trichis-drop" for="trichis-files" style="display:block;max-width:720px;padding:48px 24px;border:2px dashed #8c8f94;border-radius:8px;text-align:center;background:#fff;cursor:pointer">
            <strong>Sleep bestanden hierheen</strong><br>of klik om te kiezen
            <input id="trichis-files" type="file" multiple accept="video/*,image/*" style="display:none">
        </label>

        <table class="widefat striped" id="trichis-results" style="max-width:720px;margin-top:20px;display:none">
            <thead><tr><th>Bestand</th><th>Resultaat</th></tr></thead>
            <tbody></tbody>
        </table>
        <p id="trichis-summary" style="max-width:720px;font-weight:600"></p>
    </div>
    <script>
    (function () {
        const ajax = <?php echo wp_json_encode(admin_url('admin-ajax.php')); ?>;
        const nonce = <?php echo wp_json_encode(wp_create_nonce(TRICHIS_REPLACE_ACTION)); ?>;
        const maxBytes = <?php echo (int) $max; ?>;
        const drop = document.getElementById('trichis-drop');
        const input = document.getElementById('trichis-files');
        const table = document.getElementById('trichis-results');
        const body = table.querySelector('tbody');
        const summary = document.getElementById('trichis-summary');
        let busy = false;

        const row = (name) => {
            const tr = document.createElement('tr');
            tr.innerHTML = '<td></td><td>Wachten…</td>';
            tr.cells[0].textContent = name;
            body.appendChild(tr);
            return tr.cells[1];
        };
        const say = (cell, text, color) => { cell.textContent = text; cell.style.color = color || ''; };

        async function run(files) {
            if (busy || !files.length) return;
            busy = true;
            table.style.display = '';
            summary.textContent = '';
            const jobs = Array.from(files).map((file) => ({ file, cell: row(file.name) }));
            let replaced = 0;
            for (const { file, cell } of jobs) {
                if (file.size > maxBytes) { say(cell, 'Te groot voor de server', '#b32d2e'); continue; }
                say(cell, 'Uploaden…');
                const data = new FormData();
                data.append('action', <?php echo wp_json_encode(TRICHIS_REPLACE_ACTION); ?>);
                data.append('_ajax_nonce', nonce);
                data.append('file', file);
                try {
                    const res = await fetch(ajax, { method: 'POST', body: data, credentials: 'same-origin' });
                    const json = await res.json();
                    if (json.success) { replaced++; say(cell, json.data.message, '#008a20'); }
                    else say(cell, (json.data && json.data.message) || 'Mislukt', '#b32d2e');
                } catch (e) {
                    say(cell, 'Mislukt (verbinding of bestand te groot)', '#b32d2e');
                }
            }
            if (replaced) {
                const done = new FormData();
                done.append('action', <?php echo wp_json_encode(TRICHIS_REPLACE_DONE); ?>);
                done.append('_ajax_nonce', nonce);
                await fetch(ajax, { method: 'POST', body: done, credentials: 'same-origin' }).catch(() => {});
                summary.textContent = replaced + ' bestand(en) vervangen. De website wordt opnieuw gebouwd; over een paar minuten staat alles live.';
            } else {
                summary.textContent = 'Er is niets vervangen.';
            }
            busy = false;
            input.value = '';
        }

        input.addEventListener('change', () => run(input.files));
        ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.style.borderColor = '#2271b1'; }));
        ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.style.borderColor = '#8c8f94'; }));
        drop.addEventListener('drop', (e) => run(e.dataTransfer.files));
    })();
    </script>
    <?php
}

add_action('wp_ajax_' . TRICHIS_REPLACE_ACTION, function () {
    check_ajax_referer(TRICHIS_REPLACE_ACTION);
    if (!current_user_can('upload_files')) {
        wp_send_json_error(['message' => 'Geen rechten om bestanden te uploaden.'], 403);
    }
    $file = $_FILES['file'] ?? null;
    if (!$file || !empty($file['error']) || !is_uploaded_file($file['tmp_name'])) {
        wp_send_json_error(['message' => 'Upload mislukt (te groot voor de server?).']);
    }

    $name  = sanitize_file_name(wp_unslash($file['name']));
    $check = wp_check_filetype_and_ext($file['tmp_name'], $name);
    $mime  = $check['type'] ?: '';
    if (!$mime || !preg_match('#^(video|image)/#', $mime)) {
        wp_send_json_error(['message' => 'Alleen video- en afbeeldingsbestanden.']);
    }
    if (!empty($check['proper_filename'])) $name = $check['proper_filename'];

    $stem = trichis_replace_stem($name);
    $ids  = trichis_replace_find($stem);
    if (!$ids) {
        wp_send_json_error(['message' => 'Geen bestaand bestand met de naam "' . $stem . '" gevonden.']);
    }
    if (count($ids) > 1) {
        wp_send_json_error(['message' => 'Meerdere bestanden heten "' . $stem . '" (ID ' . implode(', ', $ids) . '); niets vervangen. Vervang deze via de mediabibliotheek.']);
    }

    $id  = $ids[0];
    $old = get_attached_file($id);
    $dir = $old ? dirname($old) : (wp_upload_dir()['path'] ?? '');
    if (!$dir || !wp_mkdir_p($dir)) {
        wp_send_json_error(['message' => 'Uploadmap niet gevonden.']);
    }

    // A fresh name while the old file is still there, so the URL changes.
    $target = trailingslashit($dir) . wp_unique_filename($dir, $name);
    if (!@move_uploaded_file($file['tmp_name'], $target)) {
        wp_send_json_error(['message' => 'Kon het bestand niet opslaan.']);
    }
    @chmod($target, 0644);

    // Remove the old file and every generated size of it.
    $old_meta = wp_get_attachment_metadata($id);
    $backup   = get_post_meta($id, '_wp_attachment_backup_sizes', true);
    if ($old && file_exists($old) && realpath($old) !== realpath($target)) {
        wp_delete_attachment_files($id, is_array($old_meta) ? $old_meta : [], is_array($backup) ? $backup : [], $old);
    }
    delete_post_meta($id, '_wp_attachment_backup_sizes');

    update_attached_file($id, $target);
    wp_update_post(['ID' => $id, 'post_mime_type' => $mime]);

    require_once ABSPATH . 'wp-admin/includes/image.php';
    require_once ABSPATH . 'wp-admin/includes/media.php';
    $meta = wp_generate_attachment_metadata($id, $target);
    if (is_array($meta)) wp_update_attachment_metadata($id, $meta);
    clean_post_cache($id);

    wp_send_json_success(['message' => 'Vervangen (' . wp_basename($target) . ')']);
});

add_action('wp_ajax_' . TRICHIS_REPLACE_DONE, function () {
    check_ajax_referer(TRICHIS_REPLACE_ACTION);
    if (!current_user_can('upload_files')) wp_send_json_error(null, 403);
    if (function_exists('trichis_deploy_schedule')) trichis_deploy_schedule('media replaced');
    wp_send_json_success();
});
