import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import * as XLSX from 'xlsx';

const FEE_SHEET_UID = 'api::fee-sheet.fee-sheet';
const FEE_ITEM_UID = 'api::fee-item.fee-item';
const LEARNER_UID = 'api::learner.learner';
const PAYMENT_ALLOCATION_UID = 'api::payment-allocation.payment-allocation';
const MAX_FILE_BYTES = 10 * 1024 * 1024;

type UploadedFileLike = {
  filepath?: string;
  path?: string;
  tempFilePath?: string;
  buffer?: Buffer;
  mimetype?: string;
  type?: string;
  name?: string;
  originalFilename?: string;
};

type Mapping = {
  learnerCode?: string;
  learnerName?: string;
  quantity?: string;
  unitPrice?: string;
  discountPercent?: string;
  discountAmount?: string;
  itemName?: string;
  note?: string;
};

type PreviewRow = Record<string, any>;

const PREVIEW_STORE = (globalThis as any).__cogiFeeSheetImportPreviewStore
  || ((globalThis as any).__cogiFeeSheetImportPreviewStore = new Map());

function text(value: unknown) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function normalizeMapping(raw: unknown): Mapping {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const result: Mapping = {};
  for (const key of ['learnerCode', 'learnerName', 'quantity', 'unitPrice', 'discountPercent', 'discountAmount', 'itemName', 'note']) {
    const mapped = text(value[key]);
    if (mapped) (result as any)[key] = mapped;
  }
  return result;
}

function parsePositiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function resolveUploadedFile(rawFiles: any): UploadedFileLike | null {
  if (!rawFiles) return null;
  const raw = rawFiles.file || rawFiles.files || rawFiles;
  const list = Array.isArray(raw) ? raw : [raw];
  return list.find((item: any) => item && typeof item === 'object') || null;
}

async function readUploadedFile(file: UploadedFileLike) {
  if (file.buffer && Buffer.isBuffer(file.buffer)) return file.buffer;
  const filePath = file.filepath || file.path || file.tempFilePath;
  if (!filePath) throw new Error('Không đọc được đường dẫn file Excel');
  return fs.readFile(filePath);
}

function normalizeHeader(value: unknown) {
  return text(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectField(header: string): string {
  const key = normalizeHeader(header);
  if (['ma hs', 'ma hoc sinh', 'mahs', 'student code', 'learner code', 'studentcode', 'maso hoc sinh'].includes(key)) return 'learnerCode';
  if (['ho ten', 'ho va ten', 'fullname', 'full name', 'ten hoc sinh', 'hovaten'].includes(key)) return 'learnerName';
  if (['tong buoi', 'so luong', 'so buoi', 'quantity', 'sessions', 'tong so buoi'].includes(key)) return 'quantity';
  if (['don gia', 'unit price', 'price', 'gia'].includes(key)) return 'unitPrice';
  if (['giam gia phan tram', 'giam', 'giam %', 'discount percent', 'discount %', 'phan tram giam gia'].includes(key)) return 'discountPercent';
  if (['giam gia bang tien', 'giam tien', 'discount amount', 'discount money', 'so tien giam'].includes(key)) return 'discountAmount';
  if (['ten mat hang tuy chinh', 'ten mat hang', 'item name', 'custom item name', 'ten khoan phi'].includes(key)) return 'itemName';
  if (['ghi chu', 'note', 'description', 'chu thich'].includes(key)) return 'note';
  return '';
}

function readWorkbook(file: UploadedFileLike) {
  return readUploadedFile(file).then((buffer) => {
    if (buffer.length > MAX_FILE_BYTES) throw new Error('File Excel vượt quá giới hạn 10MB');
    const workbook = XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellDates: false });
    if (!workbook.SheetNames.length) throw new Error('File Excel không có worksheet');
    return workbook;
  });
}

function getCellRaw(sheet: XLSX.WorkSheet, rowIndex: number, columnIndex: number) {
  const address = XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex });
  const cell = sheet[address] as XLSX.CellObject | undefined;
  if (!cell) return '';
  if ((cell as any).f && (cell.v === undefined || cell.v === null || cell.v === '')) {
    return { formulaError: true };
  }
  if (typeof cell.w === 'string' && cell.w.trim()) return cell.w;
  if (cell.v !== undefined && cell.v !== null) return cell.v;
  return '';
}

function parseLearnerCode(value: unknown) {
  if (value === null || value === undefined) return '';
  const textValue = String(value).trim();
  if (!textValue) return '';
  if (/^[+-]?\d+\.0+$/.test(textValue)) return textValue.replace(/\.0+$/, '');
  if (/^[+-]?\d+,\d+$/.test(textValue) && textValue.includes(',')) return textValue.replace(/,/g, '');
  return textValue;
}

function parseNumberValue(value: unknown, fieldLabel: string) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && (value as any).formulaError) throw new Error(`Ô công thức ở cột ${fieldLabel} không có giá trị hợp lệ`);
  if (typeof value === 'number') return Number.isFinite(value) ? roundMoney(value) : null;
  let textValue = String(value).trim().replace(/\s/g, '');
  if (!textValue) return null;
  if (/^-?\d{1,3}(?:\.\d{3})+$/.test(textValue)) textValue = textValue.replace(/\./g, '');
  else if (/^-?\d{1,3}(?:,\d{3})+$/.test(textValue)) textValue = textValue.replace(/,/g, '');
  textValue = textValue.replace(/,/g, '.');
  const parsed = Number(textValue);
  return Number.isFinite(parsed) ? roundMoney(parsed) : null;
}

async function findLearnerByCode(tenantId: number, code: string) {
  const rows = await strapi.db.query(LEARNER_UID).findMany({
    where: {
      tenant: { id: { $eq: tenantId } },
      code: { $eqi: code },
    },
    select: ['id', 'code', 'fullName'],
  });
  return rows || [];
}

async function getPaidAmount(feeItemId: number, trx?: any) {
  const allocations = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: {
      feeItem: { id: { $eq: feeItemId } },
      status: { $ne: 'reversed' },
    },
    select: ['amount'],
    ...(trx ? { transacting: trx } : {}),
  });
  return roundMoney((allocations || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0));
}

function snapshotFeeSheetAndItems(feeSheet: any, items: any[]) {
  return crypto.createHash('sha256').update(JSON.stringify({
    feeSheet: {
      id: feeSheet?.id,
      name: feeSheet?.name,
      code: feeSheet?.code,
      itemCode: feeSheet?.itemCode,
      itemName: feeSheet?.itemName,
      sourceCode: feeSheet?.sourceCode,
      period: feeSheet?.period,
      fromDate: feeSheet?.fromDate,
      toDate: feeSheet?.toDate,
      feeSheetStatus: feeSheet?.feeSheetStatus || feeSheet?.status,
      note: feeSheet?.note,
    },
    items: items.map((item) => ({
      id: item.id,
      learnerId: item.learner?.id || item.learner,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountPercent: item.discountPercent,
      discountAmount: item.discountAmount,
      amount: item.amount,
      itemName: item.itemName,
      note: item.note,
      feeItemPaymentStatus: item.feeItemPaymentStatus || item.status,
      paidAmount: item.paidAmount || 0,
    })).sort((a: any, b: any) => Number(a.id || 0) - Number(b.id || 0)),
  })).digest('hex');
}

export function createFeeSheetImportTemplate(withIllustration: boolean) {
  const workbook = XLSX.utils.book_new();
  const headers = [
    'Mã học sinh',
    'Họ tên',
    'Số lượng',
    'Đơn giá',
    'Giảm %',
    'Giảm tiền',
    'Tên mặt hàng',
    'Ghi chú',
  ];
  const rows: any[] = [headers];
  if (withIllustration) {
    rows.push(['00123', 'Học sinh minh họa A', 6, 90000, 0, 0, 'HP Toán riêng', 'Dòng minh họa']);
    rows.push(['00456', 'Học sinh minh họa B', 8, 120000, 10, 5000, '', 'Không có tên mặt hàng riêng']);
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = [
    { wch: 16 }, { wch: 24 }, { wch: 12 }, { wch: 14 },
    { wch: 12 }, { wch: 14 }, { wch: 28 }, { wch: 28 },
  ];
  for (let row = 1; row < rows.length; row += 1) {
    const address = XLSX.utils.encode_col(0) + XLSX.utils.encode_row(row);
    sheet[address] = { t: 's', v: String(rows[row]?.[0] || '') };
  }
  sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: headers.length - 1 } }) };
  XLSX.utils.book_append_sheet(workbook, sheet, 'Bảng phí');

  const guide = XLSX.utils.aoa_to_sheet([
    ['Hướng dẫn import bảng phí'],
    ['Mã học sinh bắt buộc và được xử lý dưới dạng chuỗi.'],
    ['Số lượng hoặc Tổng buổi bắt buộc.'],
    ['Đơn giá bắt buộc, nhập đơn vị đồng, ví dụ 90000.'],
    ['Giảm % và Giảm tiền là tùy chọn. Giảm % áp dụng trước, Giảm tiền áp dụng sau.'],
    ['Tên mặt hàng để trống sẽ sử dụng tên mặc định của bảng phí.'],
    ['Không cần ánh xạ các cột Thành tiền, Ngày nộp hoặc Số tiền đã nộp.'],
  ]);
  XLSX.utils.book_append_sheet(workbook, guide, 'Hướng dẫn');

  return {
    fileName: withIllustration
      ? 'fee-sheet-import-example.xlsx'
      : 'fee-sheet-import-empty.xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }) as Buffer,
  };
}

export async function inspectFeeSheetImport(file: UploadedFileLike) {
  const workbook = await readWorkbook(file);
  const sheets = workbook.SheetNames.map((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1:A1');
    const rows: any[] = [];
    const rowLimit = Math.min(range.e.r, 49);
    for (let r = 0; r <= rowLimit; r += 1) {
      const headers: string[] = [];
      for (let c = 0; c <= range.e.c; c += 1) {
        const value = getCellRaw(sheet, r, c);
        headers[c] = typeof value === 'object' ? '' : text(value);
      }
      rows.push(headers);
    }
    let recommendedHeaderRow = 1;
    let recommendedMapping: Mapping = {};
    for (let r = 0; r < rows.length; r += 1) {
      const mapping: Mapping = {};
      for (let c = 0; c < rows[r].length; c += 1) {
        const field = detectField(rows[r][c]);
        if (field) (mapping as any)[field] = String(c + 1);
      }
      if (mapping.learnerCode && mapping.quantity && mapping.unitPrice) {
        recommendedHeaderRow = r + 1;
        recommendedMapping = mapping;
        break;
      }
    }
    return {
      name: sheetName,
      recommendedHeaderRow,
      headers: rows[recommendedHeaderRow - 1] || [],
      mapping: recommendedMapping,
      previewRows: rows.slice(0, 10),
    };
  });
  return { sheetNames: workbook.SheetNames, sheets };
}

async function buildPreview(params: {
  tenantId: number;
  feeSheetId?: number | null;
  metadata: Record<string, any>;
  file: UploadedFileLike;
  sheetName: string;
  headerRow: number;
  mapping: Mapping;
  authUserId: number;
}) {
  const workbook = await readWorkbook(params.file);
  const sheet = workbook.Sheets[params.sheetName];
  if (!sheet) throw new Error(`Worksheet không tồn tại: ${params.sheetName}`);
  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1:A1');
  const headerIndex = Math.max(0, (params.headerRow || 1) - 1);
  const columnIndex: Record<string, number | null> = {};
  for (const key of ['learnerCode', 'learnerName', 'quantity', 'unitPrice', 'discountPercent', 'discountAmount', 'itemName', 'note']) {
    columnIndex[key] = params.mapping[key] ? parsePositiveInt(params.mapping[key]) - 1 : null;
  }
  if (columnIndex.learnerCode === null) throw new Error('Chưa ánh xạ cột Mã học sinh');
  if (columnIndex.quantity === null) throw new Error('Chưa ánh xạ cột Số lượng');
  if (columnIndex.unitPrice === null) throw new Error('Chưa ánh xạ cột Đơn giá');

  let feeSheet: any = null;
  if (params.feeSheetId) {
    feeSheet = await strapi.db.query(FEE_SHEET_UID).findOne({
      where: {
        id: params.feeSheetId,
        tenant: { id: { $eq: params.tenantId } },
      },
      populate: { tenant: { select: ['id'] } },
    });
    if (!feeSheet) throw new Error('FeeSheet không tồn tại trong tenant');
  }

  const existingItems = feeSheet
    ? await strapi.db.query(FEE_ITEM_UID).findMany({
        where: {
          feeSheet: { id: { $eq: feeSheet.id } },
          tenant: { id: { $eq: params.tenantId } },
        },
        populate: { learner: { select: ['id', 'code', 'fullName'] } },
      })
    : [];
  const sourceSnapshotHash = snapshotFeeSheetAndItems(feeSheet, existingItems || []);
  const existingByLearner = new Map<number, any[]>();
  for (const item of existingItems || []) {
    const learnerId = Number(item.learner?.id || item.learner || 0);
    if (!learnerId) continue;
    const list = existingByLearner.get(learnerId) || [];
    list.push(item);
    existingByLearner.set(learnerId, list);
  }
  for (const item of existingItems || []) {
    item.paidAmount = await getPaidAmount(Number(item.id));
  }

  const rows: PreviewRow[] = [];
  const seenCodes = new Map<string, number>();
  let createCount = 0;
  let updateCount = 0;
  let skipCount = 0;
  let errorCount = 0;
  let warningCount = 0;
  let totalRows = 0;
  let currentTotal = 0;
  let predictedTotal = 0;

  for (const item of existingItems || []) {
    currentTotal = roundMoney(currentTotal + (Number(item.amount) || 0));
  }
  predictedTotal = currentTotal;

  for (let r = headerIndex + 1; r <= range.e.r; r += 1) {
    let rowHasValue = false;
    for (let c = 0; c <= range.e.c; c += 1) {
      const value = getCellRaw(sheet, r, c);
      if (typeof value === 'object' || text(value)) rowHasValue = true;
    }
    if (!rowHasValue) continue;

    totalRows += 1;
    const rowNumber = r + 1;
    const learnerCode = parseLearnerCode(columnIndex.learnerCode !== null ? getCellRaw(sheet, r, columnIndex.learnerCode) : '');
    const learnerName = text(columnIndex.learnerName !== null ? getCellRaw(sheet, r, columnIndex.learnerName) : '');
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!learnerCode) errors.push('Thiếu mã học sinh');
    const normalizedCode = learnerCode.toLowerCase();
    if (learnerCode) {
      seenCodes.set(normalizedCode, (seenCodes.get(normalizedCode) || 0) + 1);
      if ((seenCodes.get(normalizedCode) || 0) > 1) errors.push('Mã học sinh trùng trong cùng file');
    }

    let quantity: number | null = null;
    let unitPrice: number | null = null;
    let discountPercent: number | null = null;
    let discountAmount: number | null = null;
    try {
      quantity = columnIndex.quantity !== null ? parseNumberValue(getCellRaw(sheet, r, columnIndex.quantity), 'Số lượng') : null;
      unitPrice = columnIndex.unitPrice !== null ? parseNumberValue(getCellRaw(sheet, r, columnIndex.unitPrice), 'Đơn giá') : null;
      discountPercent = columnIndex.discountPercent !== null ? parseNumberValue(getCellRaw(sheet, r, columnIndex.discountPercent), 'Giảm giá phần trăm') : null;
      discountAmount = columnIndex.discountAmount !== null ? parseNumberValue(getCellRaw(sheet, r, columnIndex.discountAmount), 'Giảm giá bằng tiền') : null;
    } catch (error: any) {
      errors.push(error?.message || 'Giá trị công thức không hợp lệ');
    }

    if (quantity === null) errors.push('Số lượng không hợp lệ');
    else if (!Number.isInteger(quantity) || quantity < 0) errors.push('Số lượng phải là số nguyên không âm');
    if (unitPrice === null) errors.push('Đơn giá không hợp lệ');
    else if (unitPrice < 0) errors.push('Đơn giá không được âm');
    if (discountPercent !== null && (discountPercent < 0 || discountPercent > 100)) errors.push('Giảm giá phần trăm phải từ 0 đến 100');
    if (discountAmount !== null && discountAmount < 0) errors.push('Giảm giá bằng tiền không được âm');

    let learner: any = null;
    if (learnerCode) {
      const matches = await findLearnerByCode(params.tenantId, learnerCode);
      if (matches.length === 0) errors.push('Mã học sinh không tồn tại trong tenant');
      else if (matches.length > 1) errors.push('Mã học sinh ánh xạ không duy nhất trong tenant');
      else learner = matches[0];
    }

    if (learnerName && learner?.fullName && learnerName !== learner.fullName) {
      warnings.push(`Họ tên Excel "${learnerName}" khác họ tên COGI "${learner.fullName}"`);
    }

    let existing: any = null;
    if (learner?.id) {
      const matches = existingByLearner.get(Number(learner.id)) || [];
      if (matches.length > 1) errors.push('FeeSheet có nhiều FeeItem cho cùng Learner');
      else if (matches.length === 1) existing = matches[0];
    }

    let action = 'SKIP';
    let oldAmount = existing ? Number(existing.amount || 0) : 0;
    let oldQuantity = existing ? Number(existing.quantity || 0) : 0;
    let oldUnitPrice = existing ? Number(existing.unitPrice || 0) : 0;
    let oldDiscountPercent = existing ? Number(existing.discountPercent || 0) : 0;
    let oldDiscountAmount = existing ? Number(existing.discountAmount || 0) : 0;
    let oldItemName = existing ? text(existing.itemName) : '';
    let oldNote = existing ? text(existing.note) : '';
    let newQuantity = existing ? oldQuantity : quantity || 0;
    let newUnitPrice = existing ? oldUnitPrice : unitPrice || 0;
    let newDiscountPercent = existing ? oldDiscountPercent : discountPercent || 0;
    let newDiscountAmount = existing ? oldDiscountAmount : discountAmount || 0;
    let newItemName = existing ? oldItemName : '';
    let newNote = existing ? oldNote : '';

    if (columnIndex.quantity !== null && quantity !== null) newQuantity = quantity;
    if (columnIndex.unitPrice !== null && unitPrice !== null) newUnitPrice = unitPrice;
    if (columnIndex.discountPercent !== null && discountPercent !== null) newDiscountPercent = discountPercent;
    if (columnIndex.discountAmount !== null && discountAmount !== null) newDiscountAmount = discountAmount;
    if (columnIndex.itemName !== null) {
      const rawItemName = text(getCellRaw(sheet, r, columnIndex.itemName));
      if (rawItemName) newItemName = rawItemName;
    }
    if (columnIndex.note !== null) {
      const rawNote = text(getCellRaw(sheet, r, columnIndex.note));
      if (rawNote) newNote = rawNote;
    }

    const gross = roundMoney(newQuantity * newUnitPrice);
    const percentDiscount = roundMoney(gross * newDiscountPercent / 100);
    const newAmount = roundMoney(Math.max(0, gross - percentDiscount - newDiscountAmount));
    const paidAmount = existing ? await getPaidAmount(existing.id) : 0;

    if (errors.length === 0) {
      if (existing) {
        const changed =
          newQuantity !== oldQuantity ||
          newUnitPrice !== oldUnitPrice ||
          newDiscountPercent !== oldDiscountPercent ||
          newDiscountAmount !== oldDiscountAmount ||
          newItemName !== oldItemName ||
          newNote !== oldNote;
        action = changed ? 'UPDATE' : 'SKIP';
        if (paidAmount > newAmount) {
          errors.push('Thành tiền mới thấp hơn tổng tiền đã phân bổ; cần xử lý thanh toán dư trước');
          action = 'ERROR';
        }
      } else {
        action = 'CREATE';
      }
    } else {
      action = 'ERROR';
    }

    if (action === 'CREATE') createCount += 1;
    else if (action === 'UPDATE') updateCount += 1;
    else if (action === 'SKIP') skipCount += 1;
    if (action === 'ERROR') errorCount += 1;
    if (warnings.length > 0) warningCount += 1;

    if (action === 'ERROR') {
      // Giữ nguyên giá trị dữ liệu hiện tại cho dòng lỗi.
    } else if (existing) {
      predictedTotal = roundMoney(predictedTotal - oldAmount + newAmount);
    } else if (action === 'CREATE') {
      predictedTotal = roundMoney(predictedTotal + newAmount);
    }

    rows.push({
      rowKey: `row-${rowNumber}`,
      rowNumber,
      learnerCode,
      excelName: learnerName,
      cogiName: learner?.fullName || '',
      action,
      oldQuantity,
      newQuantity,
      oldUnitPrice,
      newUnitPrice,
      oldDiscountPercent,
      oldDiscountPercentInput: oldDiscountPercent,
      newDiscountPercent,
      oldDiscountAmount,
      newDiscountAmount,
      oldItemName,
      newItemName,
      oldNote,
      newNote,
      oldAmount,
      newAmount,
      paidAmount,
      predictedRemaining: roundMoney(Math.max(0, newAmount - paidAmount)),
      warnings,
      errors,
      learnerId: learner?.id || null,
      feeItemId: existing?.id || null,
    });
  }

  const expectedTotal = roundMoney(currentTotal);
  const predictedTotalRounded = roundMoney(predictedTotal);

  const previewToken = crypto.randomUUID();
  const previewSnapshot = {
    tenantId: params.tenantId,
    feeSheetId: params.feeSheetId || null,
    metadata: params.metadata,
    authUserId: params.authUserId,
    sheetName: params.sheetName,
    headerRow: params.headerRow,
    mapping: params.mapping,
    rows,
    sourceSnapshotHash,
  };
  PREVIEW_STORE.set(previewToken, {
    ...previewSnapshot,
    expiresAt: Date.now() + 15 * 60 * 1000,
  });
  setTimeout(() => PREVIEW_STORE.delete(previewToken), 15 * 60 * 1000);

  return {
    previewToken,
    sheetName: params.sheetName,
    totalRows,
    createCount,
    updateCount,
    skipCount,
    errorCount,
    warningCount,
    totalAmountOld: expectedTotal,
    totalAmountNew: predictedTotalRounded,
    difference: roundMoney(predictedTotalRounded - expectedTotal),
    rows,
  };
}

export async function previewFeeSheetImport(params: {
  tenantId: number;
  feeSheetId?: number | null;
  metadata: Record<string, any>;
  file: UploadedFileLike;
  sheetName: string;
  headerRow: number;
  mapping: Mapping;
  authUserId: number;
}) {
  return buildPreview(params);
}

export async function confirmFeeSheetImport(params: {
  tenantId: number;
  previewToken: string;
  authUserId: number;
  selectedRowNumbers?: number[];
}) {
  const entry = PREVIEW_STORE.get(text(params.previewToken));
  if (!entry) throw new Error('Preview token không còn hợp lệ. Vui lòng xem trước lại.');
  if (entry.tenantId !== params.tenantId) throw new Error('Preview không thuộc tenant hiện tại');
  if (Date.now() > entry.expiresAt) {
    PREVIEW_STORE.delete(params.previewToken);
    throw new Error('Preview đã hết hạn. Vui lòng xem trước lại.');
  }
  const selectedRowNumbers = Array.from(new Set(
    (params.selectedRowNumbers || [])
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value > 0),
  ));
  if (selectedRowNumbers.length === 0) {
    throw new Error('Chưa chọn dòng hợp lệ để import.');
  }
  const selectedSet = new Set(selectedRowNumbers);
  const selectedRows = (entry.rows || []).filter((row: any) => selectedSet.has(Number(row.rowNumber)));
  const invalidSelection = selectedRows.find((row: any) => !['CREATE', 'UPDATE', 'SKIP'].includes(String(row.action || '').toUpperCase()));
  if (invalidSelection) {
    throw new Error(`Dòng ${invalidSelection.rowNumber} không hợp lệ để import.`);
  }

  return strapi.db.connection.transaction(async (trx: any) => {
    let feeSheet = null;
    if (entry.feeSheetId) {
      feeSheet = await strapi.db.query(FEE_SHEET_UID).findOne({
        where: {
          id: entry.feeSheetId,
          tenant: { id: { $eq: params.tenantId } },
        },
        populate: { tenant: { select: ['id'] } },
        transacting: trx,
      } as any);
      if (!feeSheet) throw new Error('FeeSheet đã thay đổi hoặc không còn tồn tại');
    } else {
      const metadata = entry.metadata || {};
      feeSheet = await strapi.db.query(FEE_SHEET_UID).create({
        data: {
          name: text(metadata.name),
          code: text(metadata.code) || null,
          itemCode: text(metadata.itemCode) || null,
          itemName: text(metadata.itemName) || null,
          sourceCode: text(metadata.sourceCode) || null,
          period: text(metadata.period) || null,
          fromDate: text(metadata.fromDate) || null,
          toDate: text(metadata.toDate) || null,
          feeSheetStatus: text(metadata.feeSheetStatus || metadata.status).toLowerCase() || 'draft',
          note: text(metadata.note) || null,
          tenant: params.tenantId,
        },
        transacting: trx,
      } as any);
    }

    const liveItems = await strapi.db.query(FEE_ITEM_UID).findMany({
      where: {
        feeSheet: { id: { $eq: feeSheet.id } },
        tenant: { id: { $eq: params.tenantId } },
      },
      populate: { learner: { select: ['id', 'code', 'fullName'] } },
      transacting: trx,
    } as any);
    for (const item of liveItems || []) {
      item.paidAmount = await getPaidAmount(Number(item.id), trx);
    }
    const liveSnapshot = snapshotFeeSheetAndItems(feeSheet, liveItems || []);
    const expectedSnapshotHash = entry.sourceSnapshotHash;
    if (entry.feeSheetId && expectedSnapshotHash && liveSnapshot !== expectedSnapshotHash) {
      throw new Error('Dữ liệu FeeSheet hoặc FeeItem đã thay đổi sau preview. Vui lòng xem trước lại.');
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const row of selectedRows) {
      if (row.action === 'SKIP') continue;
      if (!row.learnerId) throw new Error(`Dòng Excel ${row.rowNumber} không còn Learner hợp lệ`);

      if (row.action === 'CREATE') {
        await strapi.db.query(FEE_ITEM_UID).create({
          data: {
            feeSheet: feeSheet.id,
            learner: row.learnerId,
            itemName: row.newItemName || null,
            quantity: row.newQuantity,
            unitPrice: row.newUnitPrice,
            discountPercent: row.newDiscountPercent,
            discountAmount: row.newDiscountAmount,
            note: row.newNote || null,
            tenant: params.tenantId,
          },
          transacting: trx,
        } as any);
        created += 1;
      } else if (row.action === 'UPDATE') {
        if (!row.feeItemId) throw new Error(`Dòng Excel ${row.rowNumber} không còn FeeItem hợp lệ`);
        await strapi.db.query(FEE_ITEM_UID).update({
          where: { id: row.feeItemId },
          data: {
            itemName: row.newItemName || null,
            quantity: row.newQuantity,
            unitPrice: row.newUnitPrice,
            discountPercent: row.newDiscountPercent,
            discountAmount: row.newDiscountAmount,
            note: row.newNote || null,
            tenant: params.tenantId,
          },
          transacting: trx,
        } as any);
        updated += 1;
      }
    }

    PREVIEW_STORE.delete(params.previewToken);
    strapi.log.info(`[fee-sheet-import] ${JSON.stringify({
      tenantId: params.tenantId,
      feeSheetId: feeSheet.id,
      actorUserId: params.authUserId,
      created,
      updated,
      skipped,
      selectedRows: selectedRowNumbers.length,
      timestamp: new Date().toISOString(),
    })}`);
    return {
      feeSheetId: feeSheet.id,
      created,
      updated,
      skipped,
      errors: 0,
    };
  });
}

export { resolveUploadedFile, normalizeMapping, parsePositiveInt, text };
