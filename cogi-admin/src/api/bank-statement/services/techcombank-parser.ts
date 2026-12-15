import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import * as XLSX from 'xlsx';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const REQUIRED_COLUMNS = ['requestDate', 'transactionDate', 'externalRef', 'description', 'credit'];

export type UploadedFileLike = {
  filepath?: string;
  path?: string;
  tempFilePath?: string;
  buffer?: Buffer;
  originalFilename?: string;
  name?: string;
  size?: number;
  mimetype?: string;
  type?: string;
};

export function normalizeHeader(value: unknown) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectColumn(header: unknown) {
  const key = normalizeHeader(header);
  if (['ngay kh thuc hien requesting date', 'ngay kh thuc hien', 'requesting date'].includes(key)) return 'requestDate';
  if (['ngay giao dich transaction date', 'ngay giao dich', 'transaction date'].includes(key)) return 'transactionDate';
  if (['so but toan reference number', 'so but toan', 'reference number'].includes(key)) return 'externalRef';
  if (['dien giai description', 'dien giai', 'description'].includes(key)) return 'description';
  if (['co credit', 'co', 'credit'].includes(key)) return 'credit';
  if (['no debit', 'no', 'debit'].includes(key)) return 'debit';
  if (['ma hs', 'ma hoc sinh', 'learner code', 'student code'].includes(key)) return 'learnerCode';
  return '';
}

export function parseStatementMoney(value: unknown) {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : 0;
  let raw = String(value).trim().replace(/\s/g, '');
  if (!raw) return 0;
  const negative = raw.startsWith('-') || (raw.startsWith('(') && raw.endsWith(')'));
  raw = raw.replace(/[()]/g, '').replace(/[^\d.,-]/g, '');
  if (raw.includes('.') && raw.includes(',')) {
    raw = raw.includes('.') && raw.indexOf('.') > raw.indexOf(',')
      ? raw.replace(/,/g, '')
      : raw.replace(/\./g, '').replace(/,/g, '.');
  } else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(raw)) {
    raw = raw.replace(/\./g, '');
  } else if (/^-?\d{1,3}(?:,\d{3})+$/.test(raw)) {
    raw = raw.replace(/,/g, '');
  } else {
    raw = raw.replace(/,/g, '.');
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  const rounded = Math.round(Math.abs(parsed));
  return negative ? -rounded : rounded;
}

export function parseVietnamStatementDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed) {
      const iso = new Date(Date.UTC(parsed.y, parsed.m - 1, parsed.d, parsed.H || 0, parsed.M || 0, parsed.S || 0) - 7 * 60 * 60 * 1000);
      return iso.toISOString();
    }
  }
  const raw = String(value).trim();
  const match = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (match) {
    const year = Number(match[3].length === 2 ? `20${match[3]}` : match[3]);
    const month = Number(match[2]);
    const day = Number(match[1]);
    const hour = Number(match[4] || 0);
    const minute = Number(match[5] || 0);
    const second = Number(match[6] || 0);
    const instant = new Date(Date.UTC(year, month - 1, day, hour - 7, minute, second));
    return instant.toISOString();
  }
  const instant = new Date(raw);
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
}

export function extractLearnerCandidates(description: unknown, learnerCodes: string[]) {
  const normalizedDescription = String(description || '').toUpperCase();
  const codes = Array.from(new Set(learnerCodes.map((code) => String(code || '').trim().toUpperCase()).filter(Boolean)));
  const matched = codes.filter((code) => normalizedDescription.includes(code));
  if (matched.length) return matched;
  const patterns = normalizedDescription.match(/(?:^|[^A-Z0-9])([G][0-9]{5})(?=[^0-9]|$)|(?:^|[^0-9])([0-9]{6})(?=[^0-9]|$)/g) || [];
  return Array.from(new Set(patterns.map((part) => part.replace(/[^A-Z0-9]/g, '')).filter((value) => value.length === 6)));
}

function cellValue(sheet: XLSX.WorkSheet, row: number, col: number) {
  const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })] as XLSX.CellObject | undefined;
  if (!cell) return '';
  if (typeof cell.w === 'string' && cell.w.trim()) return cell.w;
  return cell.v ?? '';
}

function findHeader(sheet: XLSX.WorkSheet, range: XLSX.Range) {
  for (let row = range.s.r; row <= range.e.r; row += 1) {
    const mapping: Record<string, number> = {};
    for (let col = range.s.c; col <= range.e.c; col += 1) {
      const field = detectColumn(cellValue(sheet, row, col));
      if (field) mapping[field] = col;
    }
    if (REQUIRED_COLUMNS.every((field) => Number.isInteger(mapping[field]))) {
      if (!Number.isInteger(mapping.debit)) {
        for (let col = range.s.c; col <= range.e.c; col += 1) {
          const key = normalizeHeader(cellValue(sheet, row, col));
          if (key.includes('debit')) mapping.debit = col;
        }
      }
      return { row, mapping };
    }
  }
  throw new Error('Không tìm thấy dòng tiêu đề giao dịch Techcombank.');
}

function readMetadata(sheet: XLSX.WorkSheet, headerRow: number, range: XLSX.Range) {
  const values: Record<string, string> = {};
  for (let row = range.s.r; row < headerRow; row += 1) {
    for (let col = range.s.c; col <= range.e.c; col += 1) {
      const key = normalizeHeader(cellValue(sheet, row, col));
      let value = String(cellValue(sheet, row, col + 1) ?? '').trim();
      if (!value) {
        for (let nextCol = col + 2; nextCol <= Math.min(range.e.c, col + 5); nextCol += 1) {
          const candidate = String(cellValue(sheet, row, nextCol) ?? '').trim();
          if (candidate) {
            value = candidate;
            break;
          }
        }
      }
      if (!value) continue;
      if (key.includes('account number') || key.includes('so tai khoan')) values.accountNumber = values.accountNumber || value;
      if (key.includes('account name') || key.includes('ten tai khoan')) values.accountName = values.accountName || value;
      if (key.includes('bank') || key.includes('ngan hang')) values.bankName = values.bankName || value;
      if (key.includes('currency') || key.includes('loai tien')) values.currency = values.currency || value;
      if (key.includes('from date') || key.includes('tu ngay') || key.includes('period from')) values.statementFrom = values.statementFrom || value;
      if (key.includes('to date') || key.includes('den ngay') || key.includes('period to')) values.statementTo = values.statementTo || value;
    }
  }
  return values;
}

export async function readUploadedStatement(file: UploadedFileLike) {
  let buffer = file.buffer;
  if (!buffer) {
    const path = file.filepath || file.path || file.tempFilePath;
    if (!path) throw new Error('Không đọc được file sao kê');
    buffer = await fs.readFile(path);
  }
  if (buffer.length > MAX_FILE_BYTES) throw new Error('File sao kê vượt quá giới hạn 15MB');
  return buffer;
}

export async function parseTechcombankStatement(file: UploadedFileLike) {
  const buffer = await readUploadedStatement(file);
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellFormula: false });
  const sheetName = workbook.SheetNames.find((name) => normalizeHeader(name) === 'txn enquiry') || workbook.SheetNames[0];
  if (!sheetName || !workbook.Sheets[sheetName]) throw new Error('File không có worksheet sao kê hợp lệ');
  const sheet = workbook.Sheets[sheetName];
  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1:A1');
  const header = findHeader(sheet, range);
  const metadata = readMetadata(sheet, header.row, range);
  const rows: any[] = [];

  for (let row = header.row + 1; row <= range.e.r; row += 1) {
    const get = (field: string) => Number.isInteger(header.mapping[field]) ? cellValue(sheet, row, header.mapping[field]) : '';
    const requestDate = parseVietnamStatementDate(get('requestDate'));
    const transactionDate = parseVietnamStatementDate(get('transactionDate'));
    const externalRef = String(get('externalRef') ?? '').trim();
    const description = String(get('description') ?? '').trim();
    const credit = parseStatementMoney(get('credit'));
    const debit = parseStatementMoney(get('debit'));
    if (!externalRef && !description && credit === 0 && debit === 0) continue;
    if (!transactionDate) continue;
    rows.push({
      rowNumber: row + 1,
      requestDate,
      transactionDate,
      externalRef,
      externalRefNormalized: externalRef.normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase(),
      description,
      learnerCodeFromFile: String(get('learnerCode') ?? '').trim(),
      creditAmount: Math.max(0, credit),
      debitAmount: Math.max(0, debit),
    });
  }

  const accountNumber = String(metadata.accountNumber || '').replace(/\s/g, '');
  if (!accountNumber) throw new Error('Không đọc được số tài khoản từ sao kê Techcombank');
  return {
    fileName: file.originalFilename || file.name || 'bank-statement.xlsx',
    fileHash,
    fileBuffer: buffer,
    fileSize: buffer.length,
    contentType: file.mimetype || file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sheetName,
    headerRow: header.row + 1,
    bankName: metadata.bankName || 'Techcombank',
    bankCode: 'TCB',
    accountNumber,
    accountName: metadata.accountName || '',
    currency: metadata.currency || 'VND',
    statementFrom: parseVietnamStatementDate(metadata.statementFrom),
    statementTo: parseVietnamStatementDate(metadata.statementTo),
    rows,
    summary: {
      totalRows: rows.length,
      creditCount: rows.filter((row) => row.creditAmount > 0).length,
      creditTotal: rows.reduce((sum, row) => sum + row.creditAmount, 0),
      debitCount: rows.filter((row) => row.debitAmount > 0).length,
      debitTotal: rows.reduce((sum, row) => sum + row.debitAmount, 0),
    },
  };
}
