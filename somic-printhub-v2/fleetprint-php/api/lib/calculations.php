<?php
declare(strict_types=1);

if (basename($_SERVER['SCRIPT_FILENAME'] ?? '') === basename(__FILE__)) {
    http_response_code(403);
    exit;
}

const FP_DEPT_UNKNOWN = 'Unknown / Tanpa Dept';

const FP_DEFAULT_BIAYA = [
    'tarif_bw' => 100.0,
    'tarif_color' => 1400.0,
    'kuota_bw' => 20000.0,
    'kuota_color' => 1700.0,
    'rental' => 11000000.0,
    'ppn' => 11.0,
];

const FP_METRICS_LIST = [
    ['label' => 'Black & White Copy', 'key' => 'bw_copy', 'jenis' => 'BW'],
    ['label' => 'Color Copy', 'key' => 'color_copy', 'jenis' => 'COLOR'],
    ['label' => 'Black & White Print', 'key' => 'bw_print', 'jenis' => 'BW'],
    ['label' => 'Color Print', 'key' => 'color_print', 'jenis' => 'COLOR'],
];

const FP_MAPPING_KOLOM_EXCEL = [
    'bw_copy' => 'black & white copy usage',
    'color_copy' => 'color copy usage',
    'bw_print' => 'black & white print usage',
    'color_print' => 'color print usage',
];

const FP_ID_DIABAIKAN = ['', '-', 'TOTAL', 'GRAND TOTAL', 'JUMLAH'];

const FP_BULAN_STANDAR = [
    'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
    'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER',
];

function fp_bulan_alias(): array
{
    return [
        'JAN' => 'JANUARI', 'JANUARY' => 'JANUARI', 'JANUARI' => 'JANUARI', '1' => 'JANUARI',
        'FEB' => 'FEBRUARI', 'FEBRUARY' => 'FEBRUARI', 'FEBRUARI' => 'FEBRUARI', '2' => 'FEBRUARI',
        'MAR' => 'MARET', 'MARCH' => 'MARET', 'MARET' => 'MARET', '3' => 'MARET',
        'APR' => 'APRIL', 'APRIL' => 'APRIL', '4' => 'APRIL',
        'MEI' => 'MEI', 'MAY' => 'MEI', '5' => 'MEI',
        'JUN' => 'JUNI', 'JUNE' => 'JUNI', 'JUNI' => 'JUNI', '6' => 'JUNI',
        'JUL' => 'JULI', 'JULY' => 'JULI', 'JULI' => 'JULI', '7' => 'JULI',
        'AGU' => 'AGUSTUS', 'AGT' => 'AGUSTUS', 'AUG' => 'AGUSTUS', 'AUGUST' => 'AGUSTUS', 'AGUSTUS' => 'AGUSTUS', '8' => 'AGUSTUS',
        'SEP' => 'SEPTEMBER', 'SEPT' => 'SEPTEMBER', 'SEPTEMBER' => 'SEPTEMBER', '9' => 'SEPTEMBER',
        'OKT' => 'OKTOBER', 'OCT' => 'OKTOBER', 'OCTOBER' => 'OKTOBER', 'OKTOBER' => 'OKTOBER', '10' => 'OKTOBER',
        'NOV' => 'NOVEMBER', 'NOVEMBER' => 'NOVEMBER', '11' => 'NOVEMBER',
        'DES' => 'DESEMBER', 'DEC' => 'DESEMBER', 'DECEMBER' => 'DESEMBER', 'DESEMBER' => 'DESEMBER', '12' => 'DESEMBER',
    ];
}

function fp_normalisasi_nama_bulan(mixed $raw): string
{
    if ($raw === null) {
        return '';
    }
    $txt = strtoupper(trim((string) $raw));
    if ($txt === '') {
        return '';
    }
    $aliases = fp_bulan_alias();
    if (isset($aliases[$txt])) {
        return $aliases[$txt];
    }

    $onlyAlpha = (string) preg_replace('/[^A-Z]/', '', $txt);
    if (isset($aliases[$onlyAlpha])) {
        return $aliases[$onlyAlpha];
    }

    $keys = array_map('strval', array_keys($aliases));
    usort($keys, static fn(string $a, string $b): int => strlen($b) <=> strlen($a));
    foreach ($keys as $alias) {
        $aliasStr = (string) $alias;
        if (preg_match('/^[A-Z]+$/', $aliasStr) && strlen($aliasStr) >= 3 && str_starts_with($onlyAlpha, $aliasStr)) {
            return $aliases[$aliasStr];
        }
    }

    if (preg_match('/^[\d\s.\-_\/]+$/', $txt)) {
        $onlyDigit = (string) preg_replace('/[^0-9]/', '', $txt);
        if ($onlyDigit !== '' && strlen($onlyDigit) <= 2) {
            $angka = ltrim($onlyDigit, '0');
            if ($angka === '') {
                $angka = '0';
            }
            if (isset($aliases[$angka])) {
                return $aliases[$angka];
            }
        }
    }

    return $txt;
}

function fp_bulan_ke_angka(mixed $raw): ?int
{
    if (is_int($raw) && $raw >= 1 && $raw <= 12) {
        return $raw;
    }
    $norm = fp_normalisasi_nama_bulan($raw);
    $idx = array_search($norm, FP_BULAN_STANDAR, true);
    return $idx === false ? null : ($idx + 1);
}

function fp_angka_ke_nama_bulan(int $bulan): string
{
    $name = FP_BULAN_STANDAR[$bulan - 1] ?? null;
    if ($name === null) {
        return '-';
    }
    return ucfirst(strtolower($name));
}

function fp_deteksi_kode_printer(string $fileName): ?string
{
    $stem = strtoupper((string) preg_replace('/\.[^.]+$/', '', $fileName));
    if (preg_match('/PRINTER[\s_\-]*([A-D])(?![A-Z])/', $stem, $m)) {
        return $m[1];
    }
    if (preg_match('/(?<![A-Z])([A-D])(?![A-Z])/', $stem, $m)) {
        return $m[1];
    }
    return null;
}

function fp_deteksi_tahun(string $text): ?int
{
    if (preg_match('/\b(20\d{2})\b/', $text, $m)) {
        return (int) $m[1];
    }
    return null;
}

function fp_bersihkan_id(mixed $val): string
{
    if ($val === null || $val === false) {
        return '';
    }
    $s = trim((string) $val);
    if ($s === '' || in_array(strtolower($s), ['nan', 'none', 'null'], true)) {
        return '';
    }
    if (preg_match('/^\d+\.0+$/', $s)) {
        $s = explode('.', $s)[0];
    }
    if (preg_match('/^\d+$/', $s)) {
        return (string) ((int) $s);
    }
    return $s;
}

function fp_parse_numeric_cell(mixed $v): ?float
{
    if ($v === null || is_bool($v)) {
        return null;
    }
    if (is_int($v) || is_float($v)) {
        if (!is_finite((float) $v)) {
            return null;
        }
        return (float) $v;
    }
    if (is_string($v)) {
        $s = trim($v);
        if ($s === '' || str_starts_with($s, '=')) {
            return null;
        }
        if (preg_match('/^rp\.?\s*/i', $s)) {
            $s = trim((string) preg_replace('/^rp\.?\s*/i', '', $s));
            if ($s === '' || $s === '-') {
                return 0.0;
            }
        }
        $s = str_replace([',', ' ', "\xC2\xA0"], '', $s);
        if ($s === '' || !is_numeric($s)) {
            return null;
        }
        $f = (float) $s;
        return is_finite($f) ? $f : null;
    }
    return null;
}

function fp_to_int(mixed $v): int
{
    $n = fp_parse_numeric_cell($v);
    return $n === null ? 0 : (int) round($n);
}

function fp_hitung_biaya(float $klikBw, float $klikColor, array $cfg): array
{
    $kategori = static function (float $klik, float $kuota, float $tarif): array {
        $nonFree = max(0.0, $klik - $kuota);
        return [
            'klik' => $klik,
            'kuota' => $kuota,
            'tarif' => $tarif,
            'nilai' => $klik * $tarif,
            'klik_non_free' => $nonFree,
            'biaya_non_free' => $nonFree * $tarif,
            'persen_kuota' => $kuota > 0 ? ($klik / $kuota) * 100.0 : 0.0,
        ];
    };

    $bw = $kategori($klikBw, (float) $cfg['kuota_bw'], (float) $cfg['tarif_bw']);
    $color = $kategori($klikColor, (float) $cfg['kuota_color'], (float) $cfg['tarif_color']);
    $nilai = $bw['nilai'] + $color['nilai'];
    $nonFree = $bw['biaya_non_free'] + $color['biaya_non_free'];

    return [
        'BW' => $bw,
        'COLOR' => $color,
        'TOTAL' => [
            'klik' => $klikBw + $klikColor,
            'nilai' => $nilai,
            'klik_non_free' => $bw['klik_non_free'] + $color['klik_non_free'],
            'biaya_non_free' => $nonFree,
            'nilai_gratis' => $nilai - $nonFree,
            'persen_non_free' => $nilai > 0 ? ($nonFree / $nilai) * 100.0 : 0.0,
        ],
    ];
}

function fp_num_or_zero(mixed $v): float
{
    return $v === null ? 0.0 : (float) $v;
}

function fp_hitung_mesin(array $m, ?array $overrideLalu = null): ?array
{
    $kini = $m['kini'];
    if ($kini['print'] === null && $kini['a4'] === null && $kini['a3'] === null) {
        return null;
    }
    $lalu = $overrideLalu ?? $m['lalu'];
    $bw = fp_num_or_zero($kini['print']) - fp_num_or_zero($lalu['print']);
    $a3 = fp_num_or_zero($kini['a3']) - fp_num_or_zero($lalu['a3']);
    $a4 = fp_num_or_zero($kini['a4']) - fp_num_or_zero($lalu['a4']) - $a3;
    $color = $a4 + $a3;

    return [
        'bw' => $bw,
        'a4' => $a4,
        'a3' => $a3,
        'color' => $color,
        'negatif' => min($bw, $a3, $color) < 0,
        'lalu_dipakai' => $lalu,
    ];
}

function fp_hitung_tagihan(array $daftarHasil, array $params): array
{
    $mopBw = 0.0;
    $mopColor = 0.0;
    foreach ($daftarHasil as $h) {
        $mopBw += (float) $h['bw'];
        $mopColor += (float) $h['color'];
    }
    $includeBw = (float) $params['include_bw'];
    $includeColor = (float) $params['include_color'];
    $tarifBw = (float) $params['tarif_bw'];
    $tarifColor = (float) $params['tarif_color'];
    $rental = (float) $params['rental'];
    $ppnPersen = (float) $params['ppn_persen'];

    $lebihBw = max(0.0, $mopBw - $includeBw);
    $lebihColor = max(0.0, $mopColor - $includeColor);
    $biayaBw = $lebihBw * $tarifBw;
    $biayaColor = $lebihColor * $tarifColor;
    $subtotal = $rental + $biayaBw + $biayaColor;
    $ppn = ($subtotal * $ppnPersen) / 100.0;

    return [
        'mop_bw' => $mopBw,
        'mop_color' => $mopColor,
        'include_bw' => $includeBw,
        'include_color' => $includeColor,
        'lebih_bw' => $lebihBw,
        'lebih_color' => $lebihColor,
        'tarif_bw' => $tarifBw,
        'tarif_color' => $tarifColor,
        'biaya_bw' => $biayaBw,
        'biaya_color' => $biayaColor,
        'rental' => $rental,
        'subtotal' => $subtotal,
        'ppn_persen' => $ppnPersen,
        'ppn' => $ppn,
        'total' => $subtotal + $ppn,
    ];
}

function fp_beda_meter(array $a, array $b): bool
{
    return (
        fp_num_or_zero($a['bw_copy'] ?? null) !== fp_num_or_zero($b['bw_copy'] ?? null) ||
        fp_num_or_zero($a['print'] ?? null) !== fp_num_or_zero($b['print'] ?? null) ||
        fp_num_or_zero($a['a4'] ?? null) !== fp_num_or_zero($b['a4'] ?? null) ||
        fp_num_or_zero($a['a3'] ?? null) !== fp_num_or_zero($b['a3'] ?? null)
    );
}

function fp_evaluasi_sheet(array $readings, array $params, ?array $laluPerKode = null): array
{
    $mesin = [];
    foreach ($readings as $r) {
        $override = ($laluPerKode !== null && isset($laluPerKode[$r['printer_kode']]))
            ? $laluPerKode[$r['printer_kode']]
            : null;
        $h = fp_hitung_mesin($r, $override);
        if ($h === null) {
            continue;
        }
        $mesin[] = array_merge($r, [
            'bw' => $h['bw'],
            'a4' => $h['a4'],
            'a3' => $h['a3'],
            'color' => $h['color'],
            'negatif' => $h['negatif'],
            'lalu_dipakai' => $h['lalu_dipakai'],
            'lalu' => $h['lalu_dipakai'],
        ]);
    }
    return [
        'mesin' => $mesin,
        'tagihan' => fp_hitung_tagihan($mesin, $params),
    ];
}

function fp_susun_billing_multi_tahun(array $months): array
{
    usort($months, static fn(array $a, array $b): int => ($a['tahun'] <=> $b['tahun']) ?: ($a['bulan'] <=> $b['bulan']));
    $byKey = [];
    foreach ($months as $m) {
        $key = sprintf('%04d-%02d', $m['tahun'], $m['bulan']);
        $byKey[$key] = $m;
    }

    $result = [];
    foreach ($months as $m) {
        $terisi = false;
        foreach ($m['readings'] as $r) {
            if ($r['kini']['print'] !== null || $r['kini']['a4'] !== null || $r['kini']['a3'] !== null) {
                $terisi = true;
                break;
            }
        }

        $info = [
            'id' => (int) $m['id'],
            'tahun' => (int) $m['tahun'],
            'bulan' => (int) $m['bulan'],
            'periode_key' => sprintf('%04d-%02d', $m['tahun'], $m['bulan']),
            'nama_sheet' => (string) $m['nama_sheet'],
            'catatan' => (string) $m['catatan'],
            'terisi' => $terisi,
            'params' => $m['params'],
            'excel_total' => $m['excel_gran_total'],
            'sesuai' => null,
            'koreksi' => null,
            'anomali' => [],
            'bulan_acuan' => null,
            'cocok_excel' => null,
        ];

        if ($terisi) {
            $info['sesuai'] = fp_evaluasi_sheet($m['readings'], $m['params']);
            if ($m['excel_gran_total'] !== null) {
                $info['cocok_excel'] = abs($info['sesuai']['tagihan']['total'] - (float) $m['excel_gran_total']) < 1.0;
            }

            $prevTahun = $m['bulan'] === 1 ? $m['tahun'] - 1 : $m['tahun'];
            $prevBulan = $m['bulan'] === 1 ? 12 : $m['bulan'] - 1;
            $prevKey = sprintf('%04d-%02d', $prevTahun, $prevBulan);
            $acuan = $byKey[$prevKey] ?? null;

            $acuanTerisi = false;
            if ($acuan !== null) {
                foreach ($acuan['readings'] as $ar) {
                    if ($ar['kini']['print'] !== null || $ar['kini']['a4'] !== null || $ar['kini']['a3'] !== null) {
                        $acuanTerisi = true;
                        break;
                    }
                }
            }

            if ($acuan !== null && $acuanTerisi) {
                $info['bulan_acuan'] = [
                    'tahun' => $prevTahun,
                    'bulan' => $prevBulan,
                    'label' => fp_angka_ke_nama_bulan($prevBulan) . ' ' . $prevTahun,
                ];
                $harapan = [];
                foreach ($acuan['readings'] as $ar) {
                    $harapan[$ar['printer_kode']] = $ar['kini'];
                }
                foreach ($m['readings'] as $r) {
                    $pk = $r['printer_kode'];
                    if (isset($harapan[$pk]) && fp_beda_meter($r['lalu'], $harapan[$pk])) {
                        $info['anomali'][] = [
                            'kode' => $pk,
                            'tertulis' => $r['lalu'],
                            'seharusnya' => $harapan[$pk],
                        ];
                    }
                }
                if (count($info['anomali']) > 0) {
                    $info['koreksi'] = fp_evaluasi_sheet($m['readings'], $m['params'], $harapan);
                }
            }
        }

        $result[] = $info;
    }

    return $result;
}
