import type { CSSProperties } from 'react';
import type { PreviewProps } from '../types';
import { colLetter, formatCell, numberFormat, parseAddress, sumColumn, toNumber } from './format';
import styles from './Preview.module.css';
import type { ExcelColumn, ExcelSheetData } from './schema';

/** Kích thước cố định (px) của khung 1440×900; dùng để tính số dòng/cột cần điền cho kín. */
const W = 1440;
const H = 900;
const ROW_HEAD_W = 46;
const ROW_H = 22;
const FILLER_COL_W = 100;
const H_TITLE = 36;
const H_MENU = 28;
const H_RIBBON = 64;
const H_FORMULA = 28;
const H_SHEETS = 28;
const H_STATUS = 24;

const MENU = ['Tệp', 'Trang chủ', 'Chèn', 'Bố cục', 'Công thức', 'Dữ liệu', 'Xem'];
const RIBBON_GROUPS = ['Bảng nhớ tạm', 'Phông chữ', 'Căn chỉnh', 'Số', 'Kiểu', 'Ô', 'Chỉnh sửa'];

const FALLBACK_COLUMN: ExcelColumn = {
  title: '',
  width: FILLER_COL_W,
  align: 'left',
  type: 'text',
};

type SheetRow =
  { kind: 'header' } | { kind: 'data'; index: number } | { kind: 'total' } | { kind: 'empty' };

export function ExcelSheetPreview({ data }: PreviewProps<ExcelSheetData>) {
  const columns = data.columns ?? [];
  const rows = data.rows ?? [];
  const totalCols = (data.totalColumns ?? []).filter((i) => i >= 0 && i < columns.length);
  const showTotal = Boolean(data.showTotal) && totalCols.length > 0;
  const sheets = [
    data.sheetName || 'Sheet1',
    ...(data.otherSheets ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ];

  /* ---- bố cục: điền dòng/cột trống cho kín khung ---- */
  const gridHeight =
    H - (H_TITLE + H_MENU + H_RIBBON + (data.showFormulaBar ? H_FORMULA : 0) + H_SHEETS + H_STATUS);
  const rowsFit = Math.floor((gridHeight - ROW_H) / ROW_H);

  const sheetRows: SheetRow[] = [{ kind: 'header' }];
  rows.forEach((_, index) => sheetRows.push({ kind: 'data', index }));
  if (showTotal) sheetRows.push({ kind: 'total' });
  while (sheetRows.length < rowsFit) sheetRows.push({ kind: 'empty' });

  const usedWidth = columns.reduce((sum, c) => sum + (c?.width ?? FILLER_COL_W), 0);
  const fillerCount = Math.max(0, Math.ceil((W - ROW_HEAD_W - usedWidth) / FILLER_COL_W));
  const allColumns: ExcelColumn[] = [
    ...columns,
    ...Array.from({ length: fillerCount }, () => FALLBACK_COLUMN),
  ];

  /* ---- ô đang chọn ---- */
  const selected = parseAddress(data.selectedCell ?? '');
  const selRowIdx = selected ? selected.row - 1 : -1; // vị trí trong sheetRows
  const selColIdx = selected ? selected.col : -1;

  const totals = totalCols.map((ci) => ({
    ci,
    value: sumColumn(rows, ci, columns[ci]?.type ?? 'number'),
  }));
  const grandSum = totals.reduce((s, t) => s + t.value, 0);

  const rawFormula = (): string => {
    const target = sheetRows[selRowIdx];
    if (!target || selColIdx < 0) return '';
    if (target.kind === 'header') return columns[selColIdx]?.title ?? '';
    if (target.kind === 'data') return rows[target.index]?.cells?.[selColIdx] ?? '';
    if (target.kind === 'total' && totalCols.includes(selColIdx)) {
      const L = colLetter(selColIdx);
      return `=SUM(${L}2:${L}${rows.length + 1})`;
    }
    return '';
  };

  const cell = (row: SheetRow, ri: number, ci: number) => {
    const col = allColumns[ci] ?? FALLBACK_COLUMN;
    const isReal = ci < columns.length;
    const style: CSSProperties = { textAlign: col.align };
    const classes: string[] = [];
    let content = '';

    if (row.kind === 'header') {
      content = isReal ? col.title : '';
      classes.push(styles.headerCell!);
    } else if (row.kind === 'data') {
      const r = rows[row.index];
      if (isReal) content = formatCell(r?.cells?.[ci], col.type);
      if (r?.bold) style.fontWeight = 700;
      if (r?.bg) style.background = r.bg;
    } else if (row.kind === 'total') {
      classes.push(styles.totalCell!);
      style.fontWeight = 700;
      if (ci === 0 && !totalCols.includes(0)) content = 'Tổng';
      const t = totals.find((x) => x.ci === ci);
      if (t) {
        const type = col.type === 'text' || col.type === 'date' ? 'number' : col.type;
        content = formatCell(String(t.value), type);
      }
    }
    if (ri === selRowIdx && ci === selColIdx) classes.push(styles.selected!);
    return (
      <td key={ci} className={classes.join(' ')} style={style}>
        {content}
      </td>
    );
  };

  return (
    <div className={styles.root} style={{ width: W, height: H }}>
      <div className={styles.titleBar} style={{ height: H_TITLE }}>
        <span className={styles.appIcon} />
        <span className={styles.fileName}>{data.fileName}</span>
        <span className={styles.winControls}>
          <i />
          <i />
          <i />
        </span>
      </div>

      <div className={styles.menu} style={{ height: H_MENU }}>
        {MENU.map((m, i) => (
          <span key={m} className={i === 1 ? styles.menuActive : undefined}>
            {m}
          </span>
        ))}
      </div>

      <div className={styles.ribbon} style={{ height: H_RIBBON }}>
        {RIBBON_GROUPS.map((g) => (
          <div key={g} className={styles.ribbonGroup}>
            <div className={styles.ribbonIcons}>
              <i />
              <i />
              <i />
            </div>
            <span>{g}</span>
          </div>
        ))}
      </div>

      {data.showFormulaBar && (
        <div className={styles.formulaBar} style={{ height: H_FORMULA }}>
          <span className={styles.nameBox}>{(data.selectedCell ?? '').toUpperCase()}</span>
          <span className={styles.fx}>fx</span>
          <span className={styles.formula}>{rawFormula()}</span>
        </div>
      )}

      <div className={styles.grid}>
        <table className={styles.table}>
          <colgroup>
            <col style={{ width: ROW_HEAD_W }} />
            {allColumns.map((c, i) => (
              <col key={i} style={{ width: c.width }} />
            ))}
          </colgroup>
          <thead>
            <tr style={{ height: ROW_H }}>
              <th className={styles.corner} />
              {allColumns.map((_, i) => (
                <th
                  key={i}
                  className={`${styles.colHead} ${i === selColIdx ? styles.headActive : ''}`}
                >
                  {colLetter(i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheetRows.map((row, ri) => (
              <tr key={ri} style={{ height: ROW_H }}>
                <td className={`${styles.rowHead} ${ri === selRowIdx ? styles.headActive : ''}`}>
                  {ri + 1}
                </td>
                {allColumns.map((_, ci) => cell(row, ri, ci))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={styles.sheetTabs} style={{ height: H_SHEETS }}>
        {sheets.map((s, i) => (
          <span key={i} className={`${styles.tab} ${i === 0 ? styles.tabActive : ''}`}>
            {s}
          </span>
        ))}
        <span className={styles.addTab}>+</span>
      </div>

      <div className={styles.statusBar} style={{ height: H_STATUS }}>
        <span>Sẵn sàng</span>
        <span className={styles.spacer} />
        {showTotal && (
          <span>
            Count: {rows.length}&nbsp;&nbsp;&nbsp;Sum:{' '}
            {numberFormat.format(Number.isNaN(grandSum) ? 0 : grandSum)}
          </span>
        )}
        <span className={styles.zoom}>100%</span>
      </div>
    </div>
  );
}

// toNumber được giữ ở format.ts cho test; re-export để template khác có thể dùng lại
export { toNumber };
