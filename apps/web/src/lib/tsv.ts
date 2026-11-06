/**
 * Parse văn bản TSV (clipboard từ Excel/Google Sheets) thành ma trận ô.
 * Hỗ trợ ô đặt trong dấu nháy kép (chứa tab/xuống dòng, `""` là một dấu nháy).
 * Bỏ một dấu xuống dòng ở cuối (Sheets luôn thêm).
 */
export function parseTsv(text: string): string[][] {
  const src = text.replace(/\r\n?/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;

  while (i < src.length) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === '') {
      inQuotes = true;
      i++;
    } else if (ch === '\t') {
      row.push(cell);
      cell = '';
      i++;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else {
      cell += ch;
      i++;
    }
  }
  // ô/dòng cuối nếu văn bản không kết thúc bằng xuống dòng
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Có đáng xử lý như dữ liệu bảng không (nhiều dòng hoặc nhiều cột)? */
export function looksLikeTable(text: string): boolean {
  const rows = parseTsv(text);
  return rows.length > 1 || (rows[0]?.length ?? 0) > 1;
}
