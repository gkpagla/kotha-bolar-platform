const bdt = new Intl.NumberFormat('bn-BD', { style: 'currency', currency: 'BDT' });

export function taka(paisa: number): string {
  return bdt.format(paisa / 100);
}

export function parseTaka(raw: string): number | null {
  const normalized = raw.trim().replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6));
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ''] = normalized.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
