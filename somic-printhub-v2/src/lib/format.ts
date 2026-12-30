export const BULAN_LIST = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

// CMYK Printer Palette: Cyan, Magenta, Yellow, Black (Key)
export const CMYK_PALETTE = {
  cyan: '#009FE3',
  cyanDark: '#48cae4',
  magenta: '#D81B60',
  magentaDark: '#F472B6',
  yellow: '#EAB308',
  yellowDark: '#FACC15',
  black: '#1E293B',
  blackDark: '#94A3B8',
};

export const PRINTER_COLORS = [
  CMYK_PALETTE.cyan,
  CMYK_PALETTE.magenta,
  CMYK_PALETTE.yellow,
  CMYK_PALETTE.black,
  '#0F766E',
  '#475569',
];

export const PRINTER_COLORS_DARK = [
  CMYK_PALETTE.cyanDark,
  CMYK_PALETTE.magentaDark,
  CMYK_PALETTE.yellowDark,
  CMYK_PALETTE.blackDark,
  '#2DD4BF',
  '#CBD5E1',
];

export const METRIC_COLORS: Record<string, string> = {
  bw_copy: CMYK_PALETTE.black,
  bw_print: '#475569',
  color_copy: CMYK_PALETTE.magenta,
  color_print: CMYK_PALETTE.cyan,
};

export function getMetricColor(key: string, darkMode = false): string {
  if (!darkMode) return METRIC_COLORS[key] || CMYK_PALETTE.cyan;
  switch (key) {
    case 'bw_copy':
      return CMYK_PALETTE.blackDark;
    case 'bw_print':
      return '#CBD5E1';
    case 'color_copy':
      return CMYK_PALETTE.magentaDark;
    case 'color_print':
      return CMYK_PALETTE.cyanDark;
    default:
      return CMYK_PALETTE.cyanDark;
  }
}

export const STACK_COLORS = {
  rental: CMYK_PALETTE.black,
  bw: CMYK_PALETTE.cyan,
  color: CMYK_PALETTE.magenta,
  ppn: CMYK_PALETTE.yellow,
};

export function getStackColors(darkMode = false) {
  return darkMode
    ? {
        rental: '#64748B',
        bw: CMYK_PALETTE.cyanDark,
        color: CMYK_PALETTE.magentaDark,
        ppn: CMYK_PALETTE.yellowDark,
      }
    : STACK_COLORS;
}

export const METRICS_META = [
  { key: 'bw_copy' as const, label: 'B&W Copy', fullLabel: 'Black & White Copy' },
  { key: 'color_copy' as const, label: 'Color Copy', fullLabel: 'Color Copy' },
  { key: 'bw_print' as const, label: 'B&W Print', fullLabel: 'Black & White Print' },
  { key: 'color_print' as const, label: 'Color Print', fullLabel: 'Color Print' },
];

export type MetricKey = 'bw_copy' | 'color_copy' | 'bw_print' | 'color_print';

export function namaBulan(bulan?: number | null): string {
  if (!bulan || bulan < 1 || bulan > 12) return '-';
  return BULAN_LIST[bulan - 1];
}

export function bulanSingkat(bulan?: number | null): string {
  const n = namaBulan(bulan);
  return n === '-' ? '-' : n.slice(0, 3);
}

export function fmtAngka(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '0';
  return Math.round(Number(n)).toLocaleString('id-ID');
}

export function fmtRp(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return 'Rp 0';
  const rounded = Math.round(Number(n));
  if (rounded < 0) return `-Rp ${Math.abs(rounded).toLocaleString('id-ID')}`;
  return `Rp ${rounded.toLocaleString('id-ID')}`;
}

export function fmtPersen(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return '0,0%';
  return `${Number(p).toFixed(1).replace('.', ',')}%`;
}

export function fmtJuta(n: number): string {
  return `${(n / 1_000_000).toFixed(1).replace('.', ',')} jt`;
}

export function fmtWaktu(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getPrinterColor(kode: string, index = 0, darkMode = false): string {
  const palette = darkMode ? PRINTER_COLORS_DARK : PRINTER_COLORS;
  if (kode && /^[A-Z]/i.test(kode)) {
    const idx = kode.toUpperCase().charCodeAt(0) - 65;
    return palette[Math.abs(idx) % palette.length];
  }
  return palette[index % palette.length];
}

export function initialsFromName(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Export a Recharts SVG container as a crisp high-res PNG download */
export function exportContainerSvgToPng(
  container: HTMLElement | null,
  fileName: string,
  darkMode: boolean,
  titleText?: string
): boolean {
  if (!container) return false;
  const svg = container.querySelector('svg');
  if (!svg) return false;

  const rect = svg.getBoundingClientRect();
  const width = Math.max(Math.round(rect.width), 640);
  const height = Math.max(Math.round(rect.height), 320);
  const padTop = titleText ? 52 : 24;
  const pad = 28;

  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));

  const serializer = new XMLSerializer();
  const svgStr = serializer.serializeToString(clone);
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  const img = new Image();
  img.onload = () => {
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = (width + pad * 2) * scale;
    canvas.height = (height + padTop + pad) * scale;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(scale, scale);
      ctx.fillStyle = darkMode ? '#111722' : '#ffffff';
      ctx.fillRect(0, 0, width + pad * 2, height + padTop + pad);
      if (titleText) {
        ctx.fillStyle = darkMode ? '#f1f5f9' : '#0f172a';
        ctx.font = '600 15px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillText(titleText, pad, 32);
      }
      ctx.drawImage(img, pad, padTop, width, height);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `${fileName.replace(/[\\/:*?"<>|\s]+/g, '_')}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
  };
  img.src = url;
  return true;
}
