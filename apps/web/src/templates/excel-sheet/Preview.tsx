import type { PreviewProps } from '../types';
import styles from './Preview.module.css';
import type { ExcelSheetData } from './schema';

const colLetter = (i: number) => String.fromCharCode(65 + i);

/** Bản preview cơ bản cho milestone 4; hoàn thiện (định dạng số, dòng tổng, lấp đầy 1440×900) ở milestone 5. */
export function ExcelSheetPreview({ data }: PreviewProps<ExcelSheetData>) {
  const columns = data.columns ?? [];
  const rows = data.rows ?? [];
  const sheets = [
    data.sheetName,
    ...(data.otherSheets ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ];

  return (
    <div className={styles.root}>
      <div className={styles.titleBar}>{data.fileName}</div>
      <div className={styles.toolbar} />
      {data.showFormulaBar && (
        <div className={styles.formulaBar}>
          <span className={styles.nameBox}>{data.selectedCell}</span>
          <span className={styles.formula}>fx</span>
        </div>
      )}
      <div className={styles.grid}>
        <table className={styles.table}>
          <colgroup>
            <col style={{ width: 46 }} />
            {columns.map((c, i) => (
              <col key={i} style={{ width: c?.width ?? 120 }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className={styles.corner} />
              {columns.map((_, i) => (
                <th key={i} className={styles.colHead}>
                  {colLetter(i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className={styles.headerRow}>
              <td className={styles.rowHead}>1</td>
              {columns.map((c, i) => (
                <td key={i} style={{ textAlign: c?.align }}>
                  {c?.title}
                </td>
              ))}
            </tr>
            {rows.map((r, ri) => (
              <tr key={ri} style={{ background: r?.bg, fontWeight: r?.bold ? 700 : undefined }}>
                <td className={styles.rowHead}>{ri + 2}</td>
                {columns.map((c, ci) => (
                  <td key={ci} style={{ textAlign: c?.align }}>
                    {r?.cells?.[ci]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.tabs}>
        {sheets.map((s, i) => (
          <span key={i} className={`${styles.tab} ${i === 0 ? styles.tabActive : ''}`}>
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}
