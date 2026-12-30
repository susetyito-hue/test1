<?php
declare(strict_types=1);

if (basename($_SERVER['SCRIPT_FILENAME'] ?? '') === basename(__FILE__)) {
    http_response_code(403);
    exit;
}

const FP_DEFAULT_SERIAL_MAP = [
    '596168' => 'A',
    '596169' => 'B',
    '596170' => 'C',
    '596171' => 'D',
];

const FP_LABEL_METER = ['bw copy', 'print', 'color a4', 'color a3'];
const FP_KUNCI_METER = ['bw_copy', 'print', 'a4', 'a3'];

// ============================================================================
// LOW-LEVEL PURE-PHP WORKBOOK READER (.xlsx / .xlsm / .csv)
// ============================================================================

function fp_col_letters_to_index(string $letters): int
{
    $letters = strtoupper($letters);
    $index = 0;
    $len = strlen($letters);
    for ($i = 0; $i < $len; $i++) {
        $ch = ord($letters[$i]);
        if ($ch < 65 || $ch > 90) {
            break;
        }
        $index = $index * 26 + ($ch - 64);
    }
    return max(0, $index - 1);
}

function fp_index_to_col_letters(int $index): string
{
    $letters = '';
    $n = $index + 1;
    while ($n > 0) {
        $mod = ($n - 1) % 26;
        $letters = chr(65 + $mod) . $letters;
        $n = intdiv($n - $mod, 26);
    }
    return $letters;
}

/**
 * Reads a CSV file into a single-sheet array: ['Sheet1' => [[...], ...]]
 */
function fp_read_csv_sheets(string $filePath, string $sheetLabel = 'CSV'): array
{
    $raw = (string) file_get_contents($filePath);
    if (str_starts_with($raw, "\xEF\xBB\xBF")) {
        $raw = substr($raw, 3);
    }

    // Detect delimiter from first 5 non-empty lines
    $sampleLines = array_slice(preg_split('/\r\n|\r|\n/', $raw) ?: [], 0, 5);
    $semicolons = 0;
    $commas = 0;
    foreach ($sampleLines as $line) {
        $semicolons += substr_count($line, ';');
        $commas += substr_count($line, ',');
    }
    $delimiter = $semicolons > $commas ? ';' : ',';

    $rows = [];
    $fh = fopen('php://memory', 'r+');
    if ($fh === false) {
        throw new RuntimeException('Gagal membuka buffer pembacaan CSV.');
    }
    fwrite($fh, $raw);
    rewind($fh);
    while (($row = fgetcsv($fh, 0, $delimiter, '"', '')) !== false) {
        $normalized = [];
        foreach ($row as $cell) {
            $val = trim((string) $cell);
            if ($val === '') {
                $normalized[] = null;
            } elseif (is_numeric(str_replace(',', '', $val)) && !preg_match('/^0\d+/', $val)) {
                $clean = str_replace(',', '', $val);
                $normalized[] = str_contains($clean, '.') ? (float) $clean : (int) $clean;
            } else {
                $normalized[] = $cell;
            }
        }
        $rows[] = $normalized;
    }
    fclose($fh);

    return [$sheetLabel => $rows];
}

/**
 * Reads an .xlsx / .xlsm workbook into an ordered map: ['SheetName' => [[...], ...]]
 */
function fp_read_xlsx_sheets(string $filePath): array
{
    if (!class_exists('ZipArchive')) {
        throw new RuntimeException('Ekstensi PHP ZipArchive belum aktif di XAMPP. Aktifkan extension=zip di php.ini lalu restart Apache.');
    }

    $zip = new ZipArchive();
    if ($zip->open($filePath) !== true) {
        throw new RuntimeException('File Excel tidak valid atau rusak. Pastikan format berkas adalah .xlsx / .xlsm.');
    }

    $parseXml = static function (string $entryName) use ($zip): ?SimpleXMLElement {
        $xmlStr = $zip->getFromName($entryName);
        if ($xmlStr === false || $xmlStr === '') {
            return null;
        }
        $prev = libxml_use_internal_errors(true);
        $xml = simplexml_load_string($xmlStr, 'SimpleXMLElement', LIBXML_NOCDATA | LIBXML_NOERROR | LIBXML_NOWARNING);
        libxml_clear_errors();
        libxml_use_internal_errors($prev);
        return $xml instanceof SimpleXMLElement ? $xml : null;
    };

    // 1. Load shared strings
    $sharedStrings = [];
    $ssXml = $parseXml('xl/sharedStrings.xml');
    if ($ssXml !== null) {
        foreach ($ssXml->si as $si) {
            if (isset($si->t)) {
                $sharedStrings[] = (string) $si->t;
            } else {
                $buf = '';
                if (isset($si->r)) {
                    foreach ($si->r as $run) {
                        $buf .= (string) ($run->t ?? '');
                    }
                }
                $sharedStrings[] = $buf;
            }
        }
    }

    // 2. Map rId -> target path from workbook.xml.rels
    $relsMap = [];
    $relsXml = $parseXml('xl/_rels/workbook.xml.rels');
    if ($relsXml !== null) {
        foreach ($relsXml->Relationship as $rel) {
            $attrs = $rel->attributes();
            if (!$attrs) {
                continue;
            }
            $id = (string) ($attrs['Id'] ?? '');
            $target = (string) ($attrs['Target'] ?? '');
            if ($id !== '' && $target !== '') {
                $target = ltrim($target, '/');
                if (!str_starts_with($target, 'xl/')) {
                    $target = 'xl/' . $target;
                }
                $relsMap[$id] = $target;
            }
        }
    }

    // 3. Read workbook sheets
    $wbXml = $parseXml('xl/workbook.xml');
    if ($wbXml === null) {
        $zip->close();
        throw new RuntimeException('Struktur xl/workbook.xml tidak ditemukan pada file Excel.');
    }

    $sheets = [];
    $rNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    $sheetNodes = $wbXml->sheets->sheet ?? [];
    foreach ($sheetNodes as $sheetNode) {
        $attrs = $sheetNode->attributes();
        $rAttrs = $sheetNode->attributes($rNs);
        $name = (string) ($attrs['name'] ?? 'Sheet');
        $rid = (string) ($rAttrs['id'] ?? '');
        $sheetPath = $relsMap[$rid] ?? '';
        if ($sheetPath === '' || $zip->locateName($sheetPath) === false) {
            continue;
        }

        $wsXml = $parseXml($sheetPath);
        if ($wsXml === null || !isset($wsXml->sheetData)) {
            $sheets[$name] = [];
            continue;
        }

        $grid = [];
        $maxCol = 0;
        $lastRowIdx = -1;

        foreach ($wsXml->sheetData->row as $rowNode) {
            $rowAttrs = $rowNode->attributes();
            $rNum = isset($rowAttrs['r']) ? ((int) $rowAttrs['r']) - 1 : ($lastRowIdx + 1);
            if ($rNum < 0) {
                $rNum = 0;
            }
            while ($lastRowIdx + 1 < $rNum) {
                $lastRowIdx++;
                $grid[$lastRowIdx] = [];
            }
            $rowArr = [];
            $nextCol = 0;
            foreach ($rowNode->c as $cellNode) {
                $cAttrs = $cellNode->attributes();
                $ref = (string) ($cAttrs['r'] ?? '');
                if ($ref !== '' && preg_match('/^([A-Z]+)/i', $ref, $m)) {
                    $colIdx = fp_col_letters_to_index($m[1]);
                } else {
                    $colIdx = $nextCol;
                }
                $nextCol = $colIdx + 1;
                if ($colIdx > $maxCol) {
                    $maxCol = $colIdx;
                }

                $type = (string) ($cAttrs['t'] ?? '');
                $value = null;

                if ($type === 's') {
                    $sIdx = (int) ((string) ($cellNode->v ?? '0'));
                    $value = $sharedStrings[$sIdx] ?? '';
                } elseif ($type === 'inlineStr') {
                    if (isset($cellNode->is->t)) {
                        $value = (string) $cellNode->is->t;
                    } else {
                        $buf = '';
                        if (isset($cellNode->is->r)) {
                            foreach ($cellNode->is->r as $run) {
                                $buf .= (string) ($run->t ?? '');
                            }
                        }
                        $value = $buf;
                    }
                } elseif ($type === 'str' || $type === 'e') {
                    $value = isset($cellNode->v) ? (string) $cellNode->v : null;
                } elseif ($type === 'b') {
                    $value = ((string) ($cellNode->v ?? '0')) === '1';
                } elseif (isset($cellNode->v)) {
                    $rawV = (string) $cellNode->v;
                    if ($rawV !== '' && is_numeric($rawV)) {
                        $num = (float) $rawV;
                        $value = (floor($num) == $num && abs($num) < 1e15) ? (int) $num : $num;
                    } else {
                        $value = $rawV;
                    }
                }

                $rowArr[$colIdx] = $value;
            }

            if (!empty($rowArr)) {
                $filled = [];
                $rowMax = max(array_keys($rowArr));
                for ($c = 0; $c <= $rowMax; $c++) {
                    $filled[$c] = $rowArr[$c] ?? null;
                }
                $grid[$rNum] = $filled;
            } else {
                $grid[$rNum] = [];
            }
            $lastRowIdx = $rNum;
        }

        $sheets[$name] = array_values($grid);
    }

    $zip->close();
    return $sheets;
}

function fp_load_spreadsheet_sheets(string $filePath, string $fileName): array
{
    $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
    if ($ext === 'csv') {
        $label = pathinfo($fileName, PATHINFO_FILENAME) ?: 'CSV';
        return fp_read_csv_sheets($filePath, $label);
    }
    if ($ext === 'xlsx' || $ext === 'xlsm') {
        return fp_read_xlsx_sheets($filePath);
    }
    throw new RuntimeException('Format file tidak didukung. Gunakan file .xlsx, .xlsm, atau .csv.');
}

// ============================================================================
// CELL / HEADER HELPERS
// ============================================================================

function fp_cell_text(mixed $v): string
{
    if ($v === null || is_bool($v)) {
        return '';
    }
    return trim((string) preg_replace('/\s+/', ' ', (string) $v));
}

function fp_cari_header(array $grid, array $kolomDicari, bool $semua = true, bool $fallbackBarisPertama = false): ?array
{
    $target = array_map(static fn(string $k): string => strtolower($k), $kolomDicari);
    $idxKetemu = null;

    foreach ($grid as $i => $row) {
        if (!is_array($row)) {
            continue;
        }
        $nilai = [];
        foreach ($row as $cell) {
            $t = strtolower(fp_cell_text($cell));
            if ($t !== '') {
                $nilai[$t] = true;
            }
        }
        if ($semua) {
            $cocok = true;
            foreach ($target as $t) {
                if (!isset($nilai[$t])) {
                    $cocok = false;
                    break;
                }
            }
        } else {
            $cocok = false;
            foreach ($target as $t) {
                if (isset($nilai[$t])) {
                    $cocok = true;
                    break;
                }
            }
        }
        if ($cocok) {
            $idxKetemu = $i;
            break;
        }
    }

    if ($idxKetemu === null) {
        if (!$fallbackBarisPertama || count($grid) === 0) {
            return null;
        }
        $idxKetemu = 0;
    }

    $rawHeaders = $grid[$idxKetemu] ?? [];
    $seen = [];
    $headers = [];
    foreach ($rawHeaders as $i => $h) {
        $t = fp_cell_text($h);
        $base = $t !== '' ? $t : '_kolom_' . $i;
        $key = strtolower($base);
        if (isset($seen[$key])) {
            $headers[] = $base . '__dup_' . $i;
        } else {
            $seen[$key] = true;
            $headers[] = $base;
        }
    }

    return [
        'headerIndex' => $idxKetemu,
        'headers' => $headers,
        'rows' => array_slice($grid, $idxKetemu + 1),
    ];
}

function fp_extract_headers_at(array $grid, int $headerIdx): array
{
    $maxIdx = max(0, count($grid) - 1);
    $idx = max(0, min($headerIdx, $maxIdx));
    $rawHeaders = is_array($grid[$idx] ?? null) ? $grid[$idx] : [];
    while (count($rawHeaders) > 0 && fp_cell_text(end($rawHeaders)) === '') {
        array_pop($rawHeaders);
    }
    $seen = [];
    $headers = [];
    foreach ($rawHeaders as $i => $h) {
        $t = fp_cell_text($h);
        $base = $t !== '' ? $t : 'Kolom ' . ($i + 1);
        $key = strtolower($base);
        if (isset($seen[$key])) {
            $headers[] = $base . ' (' . ($i + 1) . ')';
        } else {
            $seen[$key] = true;
            $headers[] = $base;
        }
    }
    return [
        'headerIndex' => $idx,
        'headers' => $headers,
        'rows' => array_slice($grid, $idx + 1),
    ];
}

function fp_pilih_kolom(array $daftarKolom, array $prioritas): int
{
    $lower = array_map(static fn(string $c): string => strtolower($c), $daftarKolom);
    foreach ($prioritas as $p) {
        $idx = array_search($p, $lower, true);
        if ($idx !== false) {
            return (int) $idx;
        }
    }
    foreach ($prioritas as $p) {
        foreach ($lower as $i => $c) {
            if (str_contains($c, $p)) {
                return (int) $i;
            }
        }
    }
    return -1;
}

function fp_resolve_col_index(array $headers, array $mapping, string $field, array $fallbackAliases): int
{
    if (array_key_exists($field, $mapping)) {
        $v = $mapping[$field];
        if ($v === null || $v === '' || $v === -1 || $v === '-1') {
            return -1;
        }
        if (is_int($v) || (is_string($v) && ctype_digit($v))) {
            $idx = (int) $v;
            return ($idx >= 0 && $idx < count($headers)) ? $idx : -1;
        }
        if (is_string($v)) {
            $pos = array_search(strtolower(trim($v)), array_map('strtolower', $headers), true);
            if ($pos !== false) {
                return (int) $pos;
            }
        }
    }
    return fp_pilih_kolom($headers, $fallbackAliases);
}

function fp_guess_header_row(array $grid, string $jenis = 'log'): int
{
    $limit = min(25, count($grid));
    if ($jenis === 'department') {
        $hit = fp_cari_header($grid, ['user id', 'department'], false, false);
        if ($hit !== null) {
            return (int) $hit['headerIndex'];
        }
    } else {
        $hit = fp_cari_header($grid, ['id', 'name'], true, false);
        if ($hit !== null) {
            return (int) $hit['headerIndex'];
        }
        $hit = fp_cari_header($grid, ['id', 'nama'], true, false);
        if ($hit !== null) {
            return (int) $hit['headerIndex'];
        }
    }
    $bestIdx = 0;
    $bestScore = -1;
    for ($i = 0; $i < $limit; $i++) {
        $row = is_array($grid[$i] ?? null) ? $grid[$i] : [];
        $nonEmpty = 0;
        $strCount = 0;
        foreach ($row as $c) {
            $t = fp_cell_text($c);
            if ($t !== '') {
                $nonEmpty++;
                if (!is_numeric(str_replace([',', '.', ' '], '', $t))) {
                    $strCount++;
                }
            }
        }
        if ($nonEmpty >= 2) {
            $score = $strCount * 2 + $nonEmpty;
            if ($score > $bestScore) {
                $bestScore = $score;
                $bestIdx = $i;
            }
        }
    }
    return $bestIdx;
}

function fp_is_billing_grid(array $grid): bool
{
    $limit = min(40, count($grid));
    for ($i = 0; $i < $limit; $i++) {
        $row = is_array($grid[$i] ?? null) ? $grid[$i] : [];
        $ketemu = [];
        foreach ($row as $cell) {
            $lbl = strtolower(fp_cell_text($cell));
            if (in_array($lbl, FP_LABEL_METER, true)) {
                $ketemu[] = $lbl;
            }
        }
        if (count($ketemu) >= 8) {
            return true;
        }
    }
    return false;
}

function fp_auto_map_department(array $headers): array
{
    return [
        'user_id' => fp_pilih_kolom($headers, ['user id', 'userid', 'id', 'nip', 'nik', 'kode']),
        'nama' => fp_pilih_kolom($headers, ['name', 'nama', 'nama karyawan', 'employee name', 'karyawan', 'user']),
        'department' => fp_pilih_kolom($headers, ['department', 'departemen', 'dept', 'divisi', 'bagian', 'unit kerja']),
    ];
}

function fp_auto_map_log(array $headers): array
{
    return [
        'user_id' => fp_pilih_kolom($headers, ['id', 'user id', 'userid', 'nip', 'nik', 'kode']),
        'nama' => fp_pilih_kolom($headers, ['name', 'nama', 'user name', 'karyawan', 'pengguna']),
        'bw_copy' => fp_pilih_kolom($headers, [FP_MAPPING_KOLOM_EXCEL['bw_copy'], 'b&w copy', 'bw copy', 'salin b&w', 'salin bw', 'hitam putih copy', 'copy bw']),
        'bw_print' => fp_pilih_kolom($headers, [FP_MAPPING_KOLOM_EXCEL['bw_print'], 'b&w print', 'bw print', 'cetak b&w', 'cetak bw', 'hitam putih print', 'print bw']),
        'color_copy' => fp_pilih_kolom($headers, [FP_MAPPING_KOLOM_EXCEL['color_copy'], 'color copy', 'colour copy', 'salin warna', 'copy color', 'warna copy']),
        'color_print' => fp_pilih_kolom($headers, [FP_MAPPING_KOLOM_EXCEL['color_print'], 'color print', 'colour print', 'cetak warna', 'print color', 'warna print']),
    ];
}

function fp_inspect_spreadsheet(
    string $filePath,
    string $fileName,
    int $tahunDefault,
    array $serialToKode = [],
    ?int $headerRowOverride = null
): array {
    $isCsv = str_ends_with(strtolower($fileName), '.csv');
    $allSheets = fp_load_spreadsheet_sheets($filePath, $fileName);
    $serialMap = array_merge(FP_DEFAULT_SERIAL_MAP, $serialToKode);

    $detectedPrinterKode = fp_deteksi_kode_printer($fileName);
    $suggestedJenis = 'log';
    $hasBilling = false;
    $hasDept = false;
    $hasLog = false;
    $firstBulan = null;
    $firstTahun = fp_deteksi_tahun($fileName);

    $sheetsMeta = [];
    foreach ($allSheets as $rawSheetName => $grid) {
        $sheetName = (string) $rawSheetName;
        $meta = fp_ekstrak_meta_log($grid, $isCsv, $filePath);
        if ($detectedPrinterKode === null && $meta['serial'] !== null && isset($serialMap[$meta['serial']])) {
            $detectedPrinterKode = $serialMap[$meta['serial']];
        }
        $isBill = fp_is_billing_grid($grid);
        if ($isBill) {
            $hasBilling = true;
        }
        $bSheet = fp_bulan_ke_angka($sheetName);
        $tSheet = fp_deteksi_tahun($sheetName) ?? $meta['reportTahun'] ?? fp_deteksi_tahun($fileName) ?? $tahunDefault;
        if ($bSheet === null && $meta['reportBulan'] !== null) {
            $bSheet = $meta['reportBulan'];
        }
        if ($firstBulan === null && $bSheet !== null) {
            $firstBulan = $bSheet;
            $firstTahun = $tSheet;
        }

        $hdrIdx = $headerRowOverride !== null ? $headerRowOverride : fp_guess_header_row($grid, $isBill ? 'billing' : 'log');
        $extracted = fp_extract_headers_at($grid, $hdrIdx);
        $deptMap = fp_auto_map_department($extracted['headers']);
        $logMap = fp_auto_map_log($extracted['headers']);
        if ($deptMap['department'] >= 0 && $deptMap['user_id'] >= 0) {
            $hasDept = true;
        }
        if ($logMap['bw_copy'] >= 0 || $logMap['bw_print'] >= 0 || $logMap['color_copy'] >= 0 || $logMap['color_print'] >= 0) {
            $hasLog = true;
        }

        $samples = [];
        $sampleCount = 0;
        foreach ($extracted['rows'] as $r) {
            if (!is_array($r)) {
                continue;
            }
            $rowStr = [];
            $hasVal = false;
            for ($c = 0; $c < count($extracted['headers']); $c++) {
                $t = fp_cell_text($r[$c] ?? null);
                if ($t !== '') {
                    $hasVal = true;
                }
                $rowStr[] = $t;
            }
            if (!$hasVal) {
                continue;
            }
            $samples[] = $rowStr;
            $sampleCount++;
            if ($sampleCount >= 4) {
                break;
            }
        }

        $sheetsMeta[] = [
            'name' => $sheetName,
            'totalRows' => max(0, count($grid) - $hdrIdx - 1),
            'headerRow' => $hdrIdx,
            'headers' => $extracted['headers'],
            'sampleRows' => $samples,
            'detectedBulan' => $bSheet,
            'detectedTahun' => $tSheet,
            'isBillingFormat' => $isBill,
            'autoMapDept' => $deptMap,
            'autoMapLog' => $logMap,
        ];
    }

    if ($hasBilling) {
        $suggestedJenis = 'billing';
    } elseif ($hasDept && !$hasLog) {
        $suggestedJenis = 'department';
    } elseif ($hasLog) {
        $suggestedJenis = 'log';
    } elseif (str_contains(strtolower($fileName), 'dept') || str_contains(strtolower($fileName), 'depart')) {
        $suggestedJenis = 'department';
    } elseif (str_contains(strtolower($fileName), 'bill') || str_contains(strtolower($fileName), 'tagih')) {
        $suggestedJenis = 'billing';
    }

    return [
        'fileName' => $fileName,
        'suggestedJenis' => $suggestedJenis,
        'detectedPrinterKode' => $detectedPrinterKode,
        'detectedBulan' => $firstBulan,
        'detectedTahun' => $firstTahun ?? $tahunDefault,
        'sheets' => $sheetsMeta,
    ];
}

// ============================================================================
// 1. PARSER MASTER DEPARTMENT
// ============================================================================

function fp_parse_master_department(string $filePath, string $fileName, array $opts = []): array
{
    $catatan = [];
    $sheets = fp_load_spreadsheet_sheets($filePath, $fileName);
    if (count($sheets) === 0) {
        return ['sheetName' => '', 'rows' => [], 'catatan' => ['File Excel tidak memiliki sheet.']];
    }

    $sheetNames = array_map('strval', array_keys($sheets));
    $selected = is_array($opts['selectedSheets'] ?? null) && count($opts['selectedSheets']) > 0
        ? array_map('strval', $opts['selectedSheets'])
        : null;
    $sheetName = $sheetNames[0];
    if ($selected !== null && in_array($selected[0], $sheetNames, true)) {
        $sheetName = $selected[0];
    } else {
        foreach ($sheetNames as $sn) {
            if (str_contains(strtoupper($sn), 'LIST')) {
                $sheetName = $sn;
                break;
            }
        }
    }

    $grid = $sheets[$sheetName];
    if (isset($opts['headerRow']) && is_numeric($opts['headerRow'])) {
        $parsed = fp_extract_headers_at($grid, (int) $opts['headerRow']);
    } else {
        $parsed = fp_cari_header($grid, ['user id', 'department'], false, true);
    }
    if ($parsed === null) {
        return ['sheetName' => $sheetName, 'rows' => [], 'catatan' => ['Sheet master departemen kosong.']];
    }

    $colMap = is_array($opts['columnMapping'] ?? null) ? $opts['columnMapping'] : [];
    $idxId = fp_resolve_col_index($parsed['headers'], $colMap, 'user_id', ['user id', 'userid', 'id', 'nip', 'nik', 'kode']);
    $idxDept = fp_resolve_col_index($parsed['headers'], $colMap, 'department', ['department', 'departemen', 'dept', 'divisi', 'bagian']);
    $idxName = fp_resolve_col_index($parsed['headers'], $colMap, 'nama', ['name', 'nama', 'nama karyawan', 'employee name', 'karyawan']);

    if ($idxId < 0 || $idxDept < 0) {
        return [
            'sheetName' => $sheetName,
            'rows' => [],
            'catatan' => ["Kolom ID / Departemen belum dipilih atau tidak ditemukan. Sesuaikan pemetaan kolom di atas."],
        ];
    }

    $map = [];
    foreach ($parsed['rows'] as $row) {
        $uid = fp_bersihkan_id($row[$idxId] ?? null);
        $dept = fp_cell_text($row[$idxDept] ?? null);
        if ($uid === '' || $dept === '' || strtolower($dept) === 'nan') {
            continue;
        }
        $rawName = $idxName >= 0 ? fp_cell_text($row[$idxName] ?? null) : '';
        $nama = ($rawName !== '' && strtolower($rawName) !== 'nan') ? $rawName : '';
        $map[$uid] = ['user_id' => $uid, 'nama' => $nama, 'department' => $dept];
    }

    return [
        'sheetName' => $sheetName,
        'rows' => array_values($map),
        'catatan' => $catatan,
    ];
}

// ============================================================================
// 2. PARSER LOG PRINTER (A - D)
// ============================================================================

function fp_ekstrak_meta_log(array $grid, bool $isCsv, string $filePath): array
{
    $serial = null;
    $reportBulan = null;
    $reportTahun = null;

    $limit = min(8, count($grid));
    for ($i = 0; $i < $limit; $i++) {
        $row = $grid[$i] ?? [];
        $label = strtolower(fp_cell_text($row[0] ?? null));
        if ($label === 'serial number' && isset($row[1])) {
            $s = (string) preg_replace('/\.0+$/', '', fp_cell_text($row[1]));
            if ($s !== '') {
                $serial = $s;
            }
        }
        if ($label === 'report date' && isset($row[1])) {
            $v = $row[1];
            if (is_string($v) && preg_match('/^(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})$/', trim($v), $m)) {
                $b = (int) $m[2];
                if ($b >= 1 && $b <= 12) {
                    $reportBulan = $b;
                    $reportTahun = (int) $m[3];
                }
            } elseif ((is_int($v) || is_float($v)) && $v > 30000 && $v < 80000) {
                $ts = (int) (strtotime('1899-12-30 UTC') + ((int) floor((float) $v)) * 86400);
                $reportBulan = (int) gmdate('n', $ts);
                $reportTahun = (int) gmdate('Y', $ts);
            }
        }
    }

    if ($isCsv) {
        $rawLines = array_slice(file($filePath, FILE_IGNORE_NEW_LINES) ?: [], 0, 8);
        foreach ($rawLines as $line) {
            if (preg_match('/report\s*date[,;]\s*"?(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})"?/i', $line, $m)) {
                $b = (int) $m[2];
                if ($b >= 1 && $b <= 12) {
                    $reportBulan = $b;
                    $reportTahun = (int) $m[3];
                }
            }
            if ($serial === null && preg_match('/serial\s*number[,;]\s*"?([A-Za-z0-9\-]+)"?/i', $line, $sm)) {
                $serial = trim($sm[1]);
            }
        }
    }

    return [
        'serial' => $serial,
        'reportBulan' => $reportBulan,
        'reportTahun' => $reportTahun,
    ];
}

function fp_parse_log_printer(
    string $filePath,
    string $fileName,
    int $tahunDefault,
    ?string $printerOverride = null,
    array $serialToKode = [],
    array $opts = []
): array {
    $catatan = [];
    $isCsv = str_ends_with(strtolower($fileName), '.csv');
    $sheets = fp_load_spreadsheet_sheets($filePath, $fileName);
    $serialMap = array_merge(FP_DEFAULT_SERIAL_MAP, $serialToKode);

    $selected = is_array($opts['selectedSheets'] ?? null) && count($opts['selectedSheets']) > 0
        ? array_map('strval', $opts['selectedSheets'])
        : null;
    $bulanOverride = isset($opts['bulanOverride']) && is_numeric($opts['bulanOverride'])
        ? (int) $opts['bulanOverride']
        : null;
    if ($bulanOverride !== null && ($bulanOverride < 1 || $bulanOverride > 12)) {
        $bulanOverride = null;
    }
    $tahunOverride = isset($opts['tahunOverride']) && is_numeric($opts['tahunOverride'])
        ? (int) $opts['tahunOverride']
        : null;
    if ($tahunOverride !== null && ($tahunOverride < 2000 || $tahunOverride > 2100)) {
        $tahunOverride = null;
    }
    $colMap = is_array($opts['columnMapping'] ?? null) ? $opts['columnMapping'] : [];
    $hasCustomHeaderRow = isset($opts['headerRow']) && is_numeric($opts['headerRow']);

    $printerKode = ($printerOverride !== null && trim($printerOverride) !== '')
        ? strtoupper(trim($printerOverride))
        : fp_deteksi_kode_printer($fileName);

    if ($printerKode === null && count($sheets) > 0) {
        $firstGrid = reset($sheets);
        $meta = fp_ekstrak_meta_log(is_array($firstGrid) ? $firstGrid : [], $isCsv, $filePath);
        if ($meta['serial'] !== null && isset($serialMap[$meta['serial']])) {
            $printerKode = $serialMap[$meta['serial']];
            $catatan[] = sprintf(
                'Kode printer terdeteksi otomatis sebagai Printer %s dari Serial Number %s.',
                $printerKode,
                $meta['serial']
            );
        }
    }

    if ($printerKode === null) {
        return [
            'printerKode' => null,
            'sheets' => [],
            'rows' => [],
            'catatan' => [
                "Kode printer (A-D) tidak terdeteksi dari nama file '{$fileName}' maupun Serial Number. Pilih unit printer secara manual di atas.",
            ],
        ];
    }

    $rows = [];
    $sheetsUsed = [];

    foreach ($sheets as $rawSheetName => $grid) {
        $sheetName = (string) $rawSheetName;
        if ($selected !== null && !in_array($sheetName, $selected, true)) {
            continue;
        }
        if ($hasCustomHeaderRow) {
            $parsed = fp_extract_headers_at($grid, (int) $opts['headerRow']);
        } else {
            $parsed = fp_cari_header($grid, ['id', 'name'], true, count($colMap) > 0);
            if ($parsed === null) {
                $parsed = fp_cari_header($grid, ['id', 'nama'], true, false);
            }
        }
        if ($parsed === null) {
            $catatan[] = "Sheet '{$sheetName}' dilewati (header 'ID' dan 'Name' tidak ditemukan). Sesuaikan baris header & pemetaan kolom di atas.";
            continue;
        }

        $meta = fp_ekstrak_meta_log($grid, $isCsv, $filePath);
        $bulan = $bulanOverride ?? fp_bulan_ke_angka($sheetName);
        $tahun = $tahunOverride ?? fp_deteksi_tahun($sheetName) ?? fp_deteksi_tahun($fileName) ?? $tahunDefault;
        if ($bulan === null && $meta['reportBulan'] !== null) {
            $bulan = $meta['reportBulan'];
            if ($tahunOverride === null && $meta['reportTahun'] !== null) {
                $tahun = $meta['reportTahun'];
            }
            $catatan[] = sprintf(
                "Sheet '%s' menggunakan tanggal laporan %s %d dari kolom Report Date.",
                $sheetName,
                fp_angka_ke_nama_bulan($bulan),
                $tahun
            );
        }
        if ($bulan === null) {
            $catatan[] = "Sheet '{$sheetName}' dilewati (bulan belum dikenali). Pilih bulan secara manual di bagian Penyesuaian Isi Berkas.";
            continue;
        }

        $headers = $parsed['headers'];
        $idxId = fp_resolve_col_index($headers, $colMap, 'user_id', ['id', 'user id', 'userid', 'nip', 'nik', 'kode']);
        $idxName = fp_resolve_col_index($headers, $colMap, 'nama', ['name', 'nama', 'user name', 'karyawan', 'pengguna']);
        $idxBwCopy = fp_resolve_col_index($headers, $colMap, 'bw_copy', [FP_MAPPING_KOLOM_EXCEL['bw_copy'], 'b&w copy', 'bw copy', 'salin b&w', 'salin bw', 'hitam putih copy', 'copy bw']);
        $idxColorCopy = fp_resolve_col_index($headers, $colMap, 'color_copy', [FP_MAPPING_KOLOM_EXCEL['color_copy'], 'color copy', 'colour copy', 'salin warna', 'copy color', 'warna copy']);
        $idxBwPrint = fp_resolve_col_index($headers, $colMap, 'bw_print', [FP_MAPPING_KOLOM_EXCEL['bw_print'], 'b&w print', 'bw print', 'cetak b&w', 'cetak bw', 'hitam putih print', 'print bw']);
        $idxColorPrint = fp_resolve_col_index($headers, $colMap, 'color_print', [FP_MAPPING_KOLOM_EXCEL['color_print'], 'color print', 'colour print', 'cetak warna', 'print color', 'warna print']);

        if ($idxId < 0) {
            $catatan[] = "Sheet '{$sheetName}' dilewati (kolom ID belum ditemukan). Pilih kolom ID secara manual.";
            continue;
        }
        $idxId = $idxId >= 0 ? $idxId : false;
        $idxName = $idxName >= 0 ? $idxName : false;
        $idxBwCopy = $idxBwCopy >= 0 ? $idxBwCopy : false;
        $idxColorCopy = $idxColorCopy >= 0 ? $idxColorCopy : false;
        $idxBwPrint = $idxBwPrint >= 0 ? $idxBwPrint : false;
        $idxColorPrint = $idxColorPrint >= 0 ? $idxColorPrint : false;

        $countSheet = 0;
        $dilewatiBerisi = [];
        $dedupSheet = [];

        foreach ($parsed['rows'] as $row) {
            $rawName = $idxName !== false ? fp_cell_text($row[$idxName] ?? null) : '';
            $uid = $idxId !== false ? fp_bersihkan_id($row[$idxId] ?? null) : '';
            $bwCopy = $idxBwCopy !== false ? fp_to_int($row[$idxBwCopy] ?? 0) : 0;
            $colorCopy = $idxColorCopy !== false ? fp_to_int($row[$idxColorCopy] ?? 0) : 0;
            $bwPrint = $idxBwPrint !== false ? fp_to_int($row[$idxBwPrint] ?? 0) : 0;
            $colorPrint = $idxColorPrint !== false ? fp_to_int($row[$idxColorPrint] ?? 0) : 0;
            $totalKlik = $bwCopy + $colorCopy + $bwPrint + $colorPrint;

            if (in_array(strtoupper($uid), FP_ID_DIABAIKAN, true)) {
                if ($rawName !== '' && $totalKlik > 0) {
                    $dilewatiBerisi[] = "{$rawName} ({$totalKlik} klik)";
                }
                continue;
            }
            $nama = ($rawName === '' || strtolower($rawName) === 'nan') ? $uid : $rawName;

            if (isset($dedupSheet[$uid])) {
                $dedupSheet[$uid]['bw_copy'] += $bwCopy;
                $dedupSheet[$uid]['color_copy'] += $colorCopy;
                $dedupSheet[$uid]['bw_print'] += $bwPrint;
                $dedupSheet[$uid]['color_print'] += $colorPrint;
                if ($nama !== '' && $nama !== $uid) {
                    $dedupSheet[$uid]['nama'] = $nama;
                }
            } else {
                $dedupSheet[$uid] = [
                    'tahun' => $tahun,
                    'bulan' => $bulan,
                    'sheet_name' => (string) $sheetName,
                    'printer_kode' => $printerKode,
                    'user_id' => $uid,
                    'nama' => $nama,
                    'bw_copy' => $bwCopy,
                    'color_copy' => $colorCopy,
                    'bw_print' => $bwPrint,
                    'color_print' => $colorPrint,
                ];
            }
            $countSheet++;
        }

        if (count($dilewatiBerisi) > 0) {
            $catatan[] = sprintf(
                'Baris tanpa ID dilewati pada %s %d: %s.',
                fp_angka_ke_nama_bulan($bulan),
                $tahun,
                implode(', ', $dilewatiBerisi)
            );
        }

        if ($countSheet > 0) {
            $sheetsUsed[] = sprintf('%s (%s %d)', $sheetName, fp_angka_ke_nama_bulan($bulan), $tahun);
            foreach ($dedupSheet as $item) {
                $rows[] = $item;
            }
        }
    }

    return [
        'printerKode' => $printerKode,
        'sheets' => $sheetsUsed,
        'rows' => $rows,
        'catatan' => $catatan,
    ];
}

// ============================================================================
// 3. PARSER BILLING METER
// ============================================================================

function fp_parse_billing_meter(string $filePath, string $fileName, int $tahunDefault, array $opts = []): array
{
    $catatan = [];
    $allSheets = fp_load_spreadsheet_sheets($filePath, $fileName);
    $sheetsOut = [];

    $selected = is_array($opts['selectedSheets'] ?? null) && count($opts['selectedSheets']) > 0
        ? array_map('strval', $opts['selectedSheets'])
        : null;
    $bulanOverride = isset($opts['bulanOverride']) && is_numeric($opts['bulanOverride'])
        ? (int) $opts['bulanOverride']
        : null;
    if ($bulanOverride !== null && ($bulanOverride < 1 || $bulanOverride > 12)) {
        $bulanOverride = null;
    }
    $tahunOverride = isset($opts['tahunOverride']) && is_numeric($opts['tahunOverride'])
        ? (int) $opts['tahunOverride']
        : null;
    if ($tahunOverride !== null && ($tahunOverride < 2000 || $tahunOverride > 2100)) {
        $tahunOverride = null;
    }

    foreach ($allSheets as $rawSheetName => $grid) {
        $sheetName = (string) $rawSheetName;
        if ($selected !== null && !in_array($sheetName, $selected, true)) {
            continue;
        }
        $barisHdr = null;
        $kolKini = null;
        $kolLalu = null;

        foreach ($grid as $i => $row) {
            if (!is_array($row)) {
                continue;
            }
            $ketemu = [];
            foreach ($row as $j => $cell) {
                $lbl = strtolower(fp_cell_text($cell));
                if (in_array($lbl, FP_LABEL_METER, true)) {
                    $ketemu[] = ['j' => (int) $j, 'label' => $lbl];
                }
            }
            if (count($ketemu) >= 8) {
                $kini = array_slice($ketemu, 0, 4);
                $lalu = array_slice($ketemu, 4, 4);
                $kiniOk = true;
                $laluOk = true;
                for ($idx = 0; $idx < 4; $idx++) {
                    if ($kini[$idx]['label'] !== FP_LABEL_METER[$idx]) {
                        $kiniOk = false;
                    }
                    if ($lalu[$idx]['label'] !== FP_LABEL_METER[$idx]) {
                        $laluOk = false;
                    }
                }
                if ($kiniOk && $laluOk) {
                    $barisHdr = (int) $i;
                    $kolKini = [
                        'bw_copy' => $kini[0]['j'],
                        'print' => $kini[1]['j'],
                        'a4' => $kini[2]['j'],
                        'a3' => $kini[3]['j'],
                    ];
                    $kolLalu = [
                        'bw_copy' => $lalu[0]['j'],
                        'print' => $lalu[1]['j'],
                        'a4' => $lalu[2]['j'],
                        'a3' => $lalu[3]['j'],
                    ];
                    break;
                }
            }
        }

        if ($barisHdr === null || $kolKini === null || $kolLalu === null) {
            $catatan[] = "Sheet '{$sheetName}' dilewati (bukan format Billing Meter).";
            continue;
        }

        $mesin = [];
        $countGrid = count($grid);
        for ($i = $barisHdr + 1; $i < $countGrid; $i++) {
            $row = $grid[$i] ?? [];
            $stop = false;
            foreach ($row as $v) {
                if (str_starts_with(strtolower(fp_cell_text($v)), 'total mop')) {
                    $stop = true;
                    break;
                }
            }
            if ($stop) {
                break;
            }
            $model = fp_cell_text($row[1] ?? null);
            if ($model === '') {
                continue;
            }

            if (preg_match('/printer[\s_\-]*([A-Za-z])\b/i', $model, $m)) {
                $kode = strtoupper($m[1]);
            } else {
                $parts = preg_split('/\s+/', $model) ?: [$model];
                $last = end($parts) ?: '';
                $kode = $last !== '' ? strtoupper(substr($last, 0, 1)) : (string) (count($mesin) + 1);
            }

            $ambil = static function (array $kolom) use ($row): array {
                $out = [];
                foreach (FP_KUNCI_METER as $k) {
                    $out[$k] = fp_parse_numeric_cell($row[$kolom[$k]] ?? null);
                }
                return $out;
            };

            $mesin[] = [
                'kode' => $kode,
                'model' => $model,
                'equipment' => fp_cell_text($row[2] ?? null),
                'serial' => fp_cell_text($row[3] ?? null),
                'lokasi' => fp_cell_text($row[4] ?? null),
                'kini' => $ambil($kolKini),
                'lalu' => $ambil($kolLalu),
            ];
        }

        if (count($mesin) === 0) {
            $catatan[] = "Sheet '{$sheetName}' dilewati (tidak ada baris mesin).";
            continue;
        }

        $params = [
            'rental' => null,
            'include_bw' => null,
            'tarif_bw' => null,
            'include_color' => null,
            'tarif_color' => null,
            'ppn_persen' => null,
        ];
        $excelTotal = null;
        $seksi = null;

        for ($i = $barisHdr + 1; $i < $countGrid; $i++) {
            $row = $grid[$i] ?? [];
            $b = strtolower(fp_cell_text($row[1] ?? null));
            $c = strtolower(fp_cell_text($row[2] ?? null));
            $angka = [];
            foreach (array_slice($row, 3) as $v) {
                $n = fp_parse_numeric_cell($v);
                if ($n !== null) {
                    $angka[] = $n;
                }
            }

            if ($b === 'rental' && count($angka) > 0) {
                $params['rental'] = $angka[0];
            }
            if ($b === 'bw' || $b === 'color') {
                $seksi = $b;
            }
            if (str_starts_with($c, 'include') && $seksi !== null) {
                $n = fp_parse_numeric_cell($row[4] ?? null);
                if ($n !== null) {
                    if ($seksi === 'bw') {
                        $params['include_bw'] = $n;
                    } else {
                        $params['include_color'] = $n;
                    }
                }
            }
            if (str_starts_with($c, 'next charge') && $seksi !== null) {
                $n = fp_parse_numeric_cell($row[5] ?? null);
                if ($n !== null) {
                    if ($seksi === 'bw') {
                        $params['tarif_bw'] = $n;
                    } else {
                        $params['tarif_color'] = $n;
                    }
                }
            }
            foreach ($row as $v) {
                if (preg_match('/^ppn\s*(\d+(?:[.,]\d+)?)\s*%$/i', fp_cell_text($v), $mm)) {
                    $params['ppn_persen'] = (float) str_replace(',', '.', $mm[1]);
                }
            }
            if (preg_match('/gr[ae]?n?d?\s*total|gran\s*total/', $b) && !str_contains($b, 'rental') && count($angka) > 0) {
                $excelTotal = end($angka);
            }
        }

        $bulan = $bulanOverride ?? fp_bulan_ke_angka($sheetName);
        if ($bulan === null) {
            $catatan[] = "Sheet '{$sheetName}' berisi tabel Billing Meter, tetapi bulan belum terdeteksi. Pilih bulan secara manual di bagian Penyesuaian Isi Berkas.";
            continue;
        }
        $tahun = $tahunOverride ?? fp_deteksi_tahun($sheetName) ?? fp_deteksi_tahun($fileName) ?? $tahunDefault;
        $terisi = false;
        foreach ($mesin as $m) {
            if ($m['kini']['print'] !== null || $m['kini']['a4'] !== null || $m['kini']['a3'] !== null) {
                $terisi = true;
                break;
            }
        }

        $sheetsOut[] = [
            'tahun' => $tahun,
            'bulan' => $bulan,
            'nama_sheet' => (string) $sheetName,
            'terisi' => $terisi,
            'params' => $params,
            'excel_gran_total' => $excelTotal,
            'mesin' => $mesin,
        ];
    }

    return ['sheets' => $sheetsOut, 'catatan' => $catatan];
}

// ============================================================================
// 4. PURE-PHP MULTI-SHEET .XLSX EXPORTER (NO COMPOSER REQUIRED)
// ============================================================================

function fp_xml_escape(string $val): string
{
    return htmlspecialchars($val, ENT_XML1 | ENT_QUOTES, 'UTF-8');
}

function fp_neutralize_formula(string $val): string
{
    if ($val !== '' && in_array($val[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
        return "'" . $val;
    }
    return $val;
}

/**
 * $sheets = [ ['name' => 'Ringkasan', 'headers' => [...], 'rows' => [[...], ...], 'widths' => [...]], ... ]
 */
function fp_build_xlsx_binary(array $sheets): string
{
    if (!class_exists('ZipArchive')) {
        throw new RuntimeException('Ekstensi PHP ZipArchive belum aktif di XAMPP.');
    }

    $tmp = tempnam(sys_get_temp_dir(), 'fp_xlsx_');
    if ($tmp === false) {
        throw new RuntimeException('Gagal membuat berkas sementara untuk ekspor Excel.');
    }

    $zip = new ZipArchive();
    if ($zip->open($tmp, ZipArchive::OVERWRITE) !== true) {
        @unlink($tmp);
        throw new RuntimeException('Gagal membuat arsip Excel.');
    }

    // [Content_Types].xml
    $overrides = '';
    foreach ($sheets as $idx => $_) {
        $num = $idx + 1;
        $overrides .= '<Override PartName="/xl/worksheets/sheet' . $num . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    }
    $zip->addFromString(
        '[Content_Types].xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        . '<Default Extension="xml" ContentType="application/xml"/>'
        . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        . $overrides
        . '</Types>'
    );

    // _rels/.rels
    $zip->addFromString(
        '_rels/.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        . '</Relationships>'
    );

    // xl/styles.xml (style 0 = normal, style 1 = bold ocean-blue header with white text)
    $zip->addFromString(
        'xl/styles.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        . '<fonts count="2">'
        . '<font><sz val="11"/><name val="Calibri"/><color rgb="FF0F1F2E"/></font>'
        . '<font><b/><sz val="11"/><name val="Calibri"/><color rgb="FFFFFFFF"/></font>'
        . '</fonts>'
        . '<fills count="3">'
        . '<fill><patternFill patternType="none"/></fill>'
        . '<fill><patternFill patternType="gray125"/></fill>'
        . '<fill><patternFill patternType="solid"><fgColor rgb="FF184E77"/></patternFill></fill>'
        . '</fills>'
        . '<borders count="2">'
        . '<border><left/><right/><top/><bottom/><diagonal/></border>'
        . '<border><left style="thin"><color rgb="FFE1E7EE"/></left><right style="thin"><color rgb="FFE1E7EE"/></right><top style="thin"><color rgb="FFE1E7EE"/></top><bottom style="thin"><color rgb="FFE1E7EE"/></bottom><diagonal/></border>'
        . '</borders>'
        . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        . '<cellXfs count="3">'
        . '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        . '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
        . '<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>'
        . '</cellXfs>'
        . '</styleSheet>'
    );

    // xl/workbook.xml & rels
    $sheetTags = '';
    $relTags = '';
    foreach ($sheets as $idx => $sheet) {
        $num = $idx + 1;
        $safeSheetName = fp_xml_escape(mb_substr((string) $sheet['name'], 0, 31));
        $sheetTags .= '<sheet name="' . $safeSheetName . '" sheetId="' . $num . '" r:id="rId' . $num . '"/>';
        $relTags .= '<Relationship Id="rId' . $num . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' . $num . '.xml"/>';
    }
    $stylesRid = count($sheets) + 1;
    $relTags .= '<Relationship Id="rId' . $stylesRid . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';

    $zip->addFromString(
        'xl/workbook.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        . '<sheets>' . $sheetTags . '</sheets>'
        . '</workbook>'
    );
    $zip->addFromString(
        'xl/_rels/workbook.xml.rels',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        . $relTags
        . '</Relationships>'
    );

    // Worksheets
    foreach ($sheets as $idx => $sheet) {
        $num = $idx + 1;
        $colsXml = '';
        if (!empty($sheet['widths'])) {
            $colsXml = '<cols>';
            foreach ($sheet['widths'] as $cIdx => $w) {
                $colNum = $cIdx + 1;
                $colsXml .= '<col min="' . $colNum . '" max="' . $colNum . '" width="' . ((float) $w) . '" customWidth="1"/>';
            }
            $colsXml .= '</cols>';
        }

        $rowsXml = '<row r="1" ht="22" customHeight="1">';
        foreach ($sheet['headers'] as $cIdx => $hdr) {
            $ref = fp_index_to_col_letters($cIdx) . '1';
            $rowsXml .= '<c r="' . $ref . '" t="inlineStr" s="1"><is><t>' . fp_xml_escape((string) $hdr) . '</t></is></c>';
        }
        $rowsXml .= '</row>';

        $rowNum = 2;
        foreach ($sheet['rows'] as $row) {
            $rowsXml .= '<row r="' . $rowNum . '">';
            foreach (array_values($row) as $cIdx => $val) {
                $ref = fp_index_to_col_letters($cIdx) . $rowNum;
                if ($val === null || $val === '') {
                    continue;
                }
                if (is_int($val) || is_float($val)) {
                    if (is_finite((float) $val)) {
                        $rowsXml .= '<c r="' . $ref . '" s="2"><v>' . $val . '</v></c>';
                    }
                } else {
                    $safe = fp_neutralize_formula((string) $val);
                    $rowsXml .= '<c r="' . $ref . '" t="inlineStr"><is><t>' . fp_xml_escape($safe) . '</t></is></c>';
                }
            }
            $rowsXml .= '</row>';
            $rowNum++;
        }

        $zip->addFromString(
            'xl/worksheets/sheet' . $num . '.xml',
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . $colsXml
            . '<sheetData>' . $rowsXml . '</sheetData>'
            . '</worksheet>'
        );
    }

    $zip->close();
    $binary = (string) file_get_contents($tmp);
    @unlink($tmp);
    return $binary;
}

function fp_build_billing_xlsx(array $items, string $mode): string
{
    $ringRows = [];
    $mesinRows = [];

    foreach ($items as $inf) {
        if (empty($inf['terisi']) || empty($inf['sesuai'])) {
            continue;
        }
        $s = $inf['sesuai']['tagihan'];
        $k = $inf['koreksi']['tagihan'] ?? null;
        $ringRows[] = [
            $inf['tahun'],
            fp_angka_ke_nama_bulan((int) $inf['bulan']),
            $s['mop_bw'],
            $s['mop_color'],
            $s['biaya_bw'],
            $s['biaya_color'],
            $s['rental'],
            (int) round($s['ppn']),
            (int) round($s['total']),
            $inf['excel_total'] !== null ? (int) round((float) $inf['excel_total']) : '',
            $k ? $k['mop_bw'] : '',
            $k ? $k['mop_color'] : '',
            $k ? (int) round($k['total']) : '',
            !empty($inf['anomali'])
                ? 'Meter lalu tidak sama dengan ' . ($inf['bulan_acuan']['label'] ?? 'bulan sebelumnya')
                : '',
        ];

        $chosen = ($mode === 'koreksi' && !empty($inf['koreksi'])) ? $inf['koreksi'] : $inf['sesuai'];
        foreach ($chosen['mesin'] as $m) {
            $mesinRows[] = [
                $inf['tahun'],
                fp_angka_ke_nama_bulan((int) $inf['bulan']),
                $m['printer_kode'],
                $m['model'] ?? '',
                $m['lokasi'] ?? '',
                $m['serial'] ?? '',
                $m['lalu']['print'] ?? 0,
                $m['kini']['print'] ?? 0,
                $m['lalu']['a4'] ?? 0,
                $m['kini']['a4'] ?? 0,
                $m['lalu']['a3'] ?? 0,
                $m['kini']['a3'] ?? 0,
                $m['bw'],
                $m['a4'],
                $m['a3'],
                $m['color'],
            ];
        }
    }

    return fp_build_xlsx_binary([
        [
            'name' => 'Ringkasan',
            'headers' => [
                'Tahun', 'Bulan', 'MOP B&W', 'MOP Color', 'Biaya B&W', 'Biaya Color',
                'Rental', 'PPN', 'Grand Total (Sesuai)', 'Grand Total di Excel',
                'MOP B&W (Koreksi)', 'MOP Color (Koreksi)', 'Grand Total (Koreksi)', 'Catatan',
            ],
            'rows' => $ringRows,
            'widths' => [8, 13, 12, 12, 15, 15, 15, 14, 21, 21, 18, 19, 21, 40],
        ],
        [
            'name' => 'Per Mesin',
            'headers' => [
                'Tahun', 'Bulan', 'Printer', 'Model', 'Lokasi', 'Serial',
                'Print Lalu', 'Print Kini', 'A4 Lalu', 'A4 Kini', 'A3 Lalu', 'A3 Kini',
                'B&W', 'Color A4', 'Color A3', 'Color Total',
            ],
            'rows' => $mesinRows,
            'widths' => [8, 13, 9, 22, 18, 14, 13, 13, 12, 12, 12, 12, 11, 12, 12, 13],
        ],
    ]);
}

function fp_build_users_xlsx(array $rows): string
{
    $mapped = [];
    foreach ($rows as $idx => $r) {
        $mapped[] = [
            $idx + 1,
            $r['user_id'],
            $r['nama'],
            $r['department'],
            $r['bw_copy'],
            $r['bw_print'],
            $r['color_copy'],
            $r['color_print'],
            $r['total'],
        ];
    }

    return fp_build_xlsx_binary([
        [
            'name' => 'Daftar Pengguna',
            'headers' => [
                'No', 'User ID', 'Nama Karyawan', 'Department',
                'B&W Copy', 'B&W Print', 'Color Copy', 'Color Print', 'Total Klik',
            ],
            'rows' => $mapped,
            'widths' => [6, 12, 30, 22, 12, 12, 12, 12, 14],
        ],
    ]);
}

function fp_build_summary_xlsx(
    string $periodLabel,
    array $biaya,
    array $perDept,
    array $perPrinter,
    array $topUsers
): string {
    $ringRows = [
        ['Periode Laporan', $periodLabel, '', ''],
        ['Total Klik (Semua Unit)', (int) ($biaya['TOTAL']['klik'] ?? 0), 'Klik', ''],
        ['Total B&W', (int) ($biaya['BW']['klik'] ?? 0), 'Klik', 'Kuota: ' . (int) ($biaya['BW']['kuota'] ?? 0)],
        ['Kelebihan Kuota B&W', (int) ($biaya['BW']['klik_non_free'] ?? 0), 'Klik', 'Biaya: Rp ' . number_format((float) ($biaya['BW']['biaya_non_free'] ?? 0), 0, ',', '.')],
        ['Total Color', (int) ($biaya['COLOR']['klik'] ?? 0), 'Klik', 'Kuota: ' . (int) ($biaya['COLOR']['kuota'] ?? 0)],
        ['Kelebihan Kuota Color', (int) ($biaya['COLOR']['klik_non_free'] ?? 0), 'Klik', 'Biaya: Rp ' . number_format((float) ($biaya['COLOR']['biaya_non_free'] ?? 0), 0, ',', '.')],
        ['Nilai Pemakaian Bruto', (int) round((float) ($biaya['TOTAL']['nilai'] ?? 0)), 'Rp', 'Sebelum potongan kuota'],
        ['Nilai Gratis Kuota', (int) round((float) ($biaya['TOTAL']['nilai_gratis'] ?? 0)), 'Rp', 'Hemat dari kontrak'],
        ['Estimasi Biaya Berbayar', (int) round((float) ($biaya['TOTAL']['biaya_non_free'] ?? 0)), 'Rp', 'Di luar rental & PPN'],
    ];

    $deptRows = [];
    foreach ($perDept as $i => $d) {
        $deptRows[] = [
            $i + 1,
            $d['department'],
            (int) ($d['activeUsers'] ?? 0),
            (int) ($d['bwCopy'] ?? 0),
            (int) ($d['bwPrint'] ?? 0),
            (int) ($d['colorCopy'] ?? 0),
            (int) ($d['colorPrint'] ?? 0),
            (int) ($d['total'] ?? 0),
            round((float) ($d['porsi'] ?? 0), 1),
            (int) round((float) ($d['estNilai'] ?? 0)),
        ];
    }

    $printerRows = [];
    foreach ($perPrinter as $p) {
        $printerRows[] = [
            $p['kode'],
            $p['label'],
            (int) ($p['total'] ?? 0),
            round((float) ($p['persen'] ?? 0), 1),
        ];
    }

    $topRows = [];
    foreach ($topUsers as $u) {
        $topRows[] = [
            (int) ($u['rank'] ?? 0),
            $u['user_id'],
            $u['nama'],
            $u['department'],
            (int) ($u['total'] ?? 0),
            round((float) ($u['porsi'] ?? 0), 1),
        ];
    }

    return fp_build_xlsx_binary([
        [
            'name' => 'Ringkasan',
            'headers' => ['Indikator', 'Nilai', 'Satuan', 'Keterangan'],
            'rows' => $ringRows,
            'widths' => [28, 22, 10, 34],
        ],
        [
            'name' => 'Departemen',
            'headers' => ['No', 'Departemen', 'Pengguna Aktif', 'B&W Copy', 'B&W Print', 'Color Copy', 'Color Print', 'Total Klik', 'Porsi (%)', 'Nilai Bruto (Rp)'],
            'rows' => $deptRows,
            'widths' => [6, 24, 15, 11, 11, 11, 11, 12, 11, 18],
        ],
        [
            'name' => 'Per Printer',
            'headers' => ['Kode', 'Unit Printer', 'Total Klik', 'Porsi (%)'],
            'rows' => $printerRows,
            'widths' => [10, 20, 14, 12],
        ],
        [
            'name' => 'Top Karyawan',
            'headers' => ['Peringkat', 'User ID', 'Nama Karyawan', 'Departemen', 'Total Klik', 'Porsi (%)'],
            'rows' => $topRows,
            'widths' => [10, 12, 28, 22, 13, 12],
        ],
    ]);
}

