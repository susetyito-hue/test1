<?php
declare(strict_types=1);

// Prevent direct access
if (basename($_SERVER['SCRIPT_FILENAME'] ?? '') === basename(__FILE__)) {
    http_response_code(403);
    exit;
}

error_reporting(E_ALL);
ini_set('display_errors', '0');
ini_set('log_errors', '1');

date_default_timezone_set('Asia/Jakarta');

function fp_root_dir(): string
{
    return dirname(__DIR__, 2);
}

function fp_config_path(): string
{
    return fp_root_dir() . DIRECTORY_SEPARATOR . 'config.php';
}

function fp_load_config(): array
{
    static $cfg = null;
    if ($cfg !== null) {
        return $cfg;
    }

    $path = fp_config_path();
    if (!is_file($path)) {
        return [
            'installed' => false,
            'db_host' => '127.0.0.1',
            'db_port' => 3306,
            'db_name' => 'printmon_db',
            'db_user' => 'root',
            'db_pass' => '',
            'app_secret' => '',
            'admin_password' => '',
            'max_upload_mb' => 15,
        ];
    }

    $loaded = require $path;
    if (!is_array($loaded)) {
        $loaded = [];
    }

    $cfg = array_merge([
        'installed' => true,
        'db_host' => '127.0.0.1',
        'db_port' => 3306,
        'db_name' => 'printmon_db',
        'db_user' => 'root',
        'db_pass' => '',
        'app_secret' => '',
        'admin_password' => '',
        'max_upload_mb' => 15,
    ], $loaded);

    return $cfg;
}

function fp_json(mixed $data, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fp_error(string $message, int $status = 400, array $extra = []): never
{
    fp_json(array_merge(['error' => $message], $extra), $status);
}

function fp_read_json_body(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function fp_send_download(string $content, string $fileName, string $mimeType): never
{
    $safeName = preg_replace('/[^A-Za-z0-9._\-]/', '_', $fileName) ?: 'download';
    http_response_code(200);
    header('Content-Type: ' . $mimeType);
    header('Content-Disposition: attachment; filename="' . $safeName . '"');
    header('Content-Length: ' . strlen($content));
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store, no-cache, must-revalidate');
    echo $content;
    exit;
}
