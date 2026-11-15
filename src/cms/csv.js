/**
 * Xuất CSV mở được bằng Excel (có BOM UTF-8 cho tiếng Việt) và chống "chèn công thức"
 * (ô bắt đầu bằng = + - @ bị thêm dấu ' để Excel không chạy như công thức).
 */
function cell(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value);
    let s = String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
}

/**
 * @param {object[]} rows
 * @param {{key: string, label: string}[]} columns
 * @returns {string}
 */
function toCsv(rows, columns) {
    const lines = [columns.map((c) => cell(c.label)).join(',')];
    for (const r of rows) lines.push(columns.map((c) => cell(r[c.key])).join(','));
    return '﻿' + lines.join('\r\n') + '\r\n';
}

module.exports = { toCsv, cell };
