<?php
declare(strict_types=1);

if (basename($_SERVER['SCRIPT_FILENAME'] ?? '') === basename(__FILE__)) {
    http_response_code(403);
    exit;
}

function fp_pdo(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $cfg = fp_load_config();
    $host = (string) ($cfg['db_host'] ?? '127.0.0.1');
    $port = (int) ($cfg['db_port'] ?? 3306);
    $dbName = (string) ($cfg['db_name'] ?? 'printmon_db');
    $user = (string) ($cfg['db_user'] ?? 'root');
    $pass = (string) ($cfg['db_pass'] ?? '');

    if (!preg_match('/^[A-Za-z0-9_]+$/', $dbName)) {
        throw new RuntimeException('Nama database pada config.php tidak valid.');
    }

    $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $host, $port, $dbName);
    $pdo = new PDO($dsn, $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::MYSQL_ATTR_INIT_COMMAND => "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci",
    ]);

    return $pdo;
}

function fp_db_label(): string
{
    $cfg = fp_load_config();
    $dbName = (string) ($cfg['db_name'] ?? 'printmon_db');
    $port = (int) ($cfg['db_port'] ?? 3306);
    return sprintf('MySQL (%s:%d)', $dbName, $port);
}

function fp_db_query(string $sql, array $params = []): array
{
    $stmt = fp_pdo()->prepare($sql);
    $stmt->execute($params);
    return $stmt->fetchAll();
}

function fp_db_one(string $sql, array $params = []): ?array
{
    $stmt = fp_pdo()->prepare($sql);
    $stmt->execute($params);
    $row = $stmt->fetch();
    return $row === false ? null : $row;
}

function fp_db_exec(string $sql, array $params = []): int
{
    $stmt = fp_pdo()->prepare($sql);
    $stmt->execute($params);
    return $stmt->rowCount();
}

function fp_db_insert(string $sql, array $params = []): int
{
    $pdo = fp_pdo();
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    return (int) $pdo->lastInsertId();
}

function fp_db_transaction(callable $fn): mixed
{
    $pdo = fp_pdo();
    $started = !$pdo->inTransaction();
    if ($started) {
        $pdo->beginTransaction();
    }
    try {
        $result = $fn($pdo);
        if ($started) {
            $pdo->commit();
        }
        return $result;
    } catch (Throwable $e) {
        if ($started && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}
