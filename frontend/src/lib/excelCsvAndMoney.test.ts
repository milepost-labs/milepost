import { describe, expect, it } from 'vitest';
import { resolveAssetLabel, withExcelUtf8Bom } from './excelCsvAndMoney';

describe('excelCsvAndMoney (#802, #797, #803, #799)', () => {
  it('prepends UTF-8 BOM for Excel CSV compatibility without duplicating it (#802)', () => {
    const csv = 'name,amount\nJosé,100';
    expect(withExcelUtf8Bom(csv).startsWith('\uFEFF')).toBe(true);
    expect(withExcelUtf8Bom('\uFEFF' + csv).startsWith('\uFEFF\uFEFF')).toBe(false);
  });

  it('does not default omitted asset labels to USDC (#797)', () => {
    expect(resolveAssetLabel(undefined)).toBe('');
    expect(resolveAssetLabel('')).toBe('');
    expect(resolveAssetLabel('XLM')).toBe('XLM');
  });
});
