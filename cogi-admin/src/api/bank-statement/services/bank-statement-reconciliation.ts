import crypto from 'node:crypto';
import { createManualPayment, getLearnerDebt } from '../../payment/services/payment-management';
import { normalizeAccountNumber, normalizeBankCode, normalizeExternalRef } from '../../payment/services/payment-integrity';
import { extractLearnerCandidates, parseTechcombankStatement, UploadedFileLike } from './techcombank-parser';
import storageService from '../../../services/storage-service';

const BATCH_UID = 'api::bank-statement-batch.bank-statement-batch';
const TRANSACTION_UID = 'api::bank-statement-transaction.bank-statement-transaction';
const PAYMENT_UID = 'api::payment.payment';
const PAYMENT_PROFILE_UID = 'api::payment-profile.payment-profile';
const LEARNER_UID = 'api::learner.learner';
const FILE_ASSET_UID = 'api::file-asset.file-asset';
const TENANT_UID = 'api::tenant.tenant';

const PREVIEW_STORE = (globalThis as any).__cogiBankStatementPreviewStore
  || ((globalThis as any).__cogiBankStatementPreviewStore = new Map());

function text(value: unknown) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function relationId(value: any) {
  if (!value) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return Number(value.id) || null;
}

function makeTransactionKey(tenantId: number, bankCode: string, accountNumber: string, row: any) {
  const normalizedRef = normalizeExternalRef(row.externalRef);
  const reference = normalizedRef || `NOREF:${row.transactionDate}:${row.creditAmount}:${row.debitAmount}:${row.description}`;
  return `${tenantId}|${normalizeBankCode(bankCode)}|${normalizeAccountNumber(accountNumber)}|${reference}`;
}

function resultMessage(result: string) {
  return {
    matched: 'Khớp công nợ',
    underpaid: 'Nộp thiếu',
    overpaid: 'Nộp thừa',
    no_debt: 'Học sinh không còn công nợ',
    unidentified: 'Chưa nhận diện học sinh',
    multiple_learners: 'Có nhiều ứng viên học sinh',
    duplicate: 'Đã được ghi nhận',
    manual_duplicate_suspected: 'Nghi trùng giao dịch nhập tay',
    cancelled_payment: 'Liên quan Payment đã hủy',
    missing_reference: 'Thiếu mã tham chiếu',
    invalid: 'Dữ liệu không hợp lệ',
    debit_ignored: 'Giao dịch ghi nợ - bỏ qua',
    needs_review: 'Cần kiểm tra',
    not_fee: 'Không thuộc học phí',
  }[result] || result;
}

async function listMatchingProfiles(tenantId: number, bankCode: string, accountNumber: string) {
  const profiles = await strapi.db.query(PAYMENT_PROFILE_UID).findMany({
    where: {
      tenant: { id: { $eq: tenantId } },
      isActive: true,
      paymentMethod: 'bank_transfer',
    },
    select: ['id', 'name', 'code', 'bankCode', 'bankName', 'accountNumber', 'accountHolder'],
  } as any);
  const account = normalizeAccountNumber(accountNumber);
  return (profiles || []).filter((profile: any) => normalizeAccountNumber(profile.accountNumber) === account);
}

async function findPaymentDuplicate(tenantId: number, row: any, bankCode: string, accountNumber: string) {
  const ref = normalizeExternalRef(row.externalRef);
  if (!ref) return { kind: 'missing_reference', payment: null };
  const rows = await strapi.db.query(PAYMENT_UID).findMany({
    where: {
      tenant: { id: { $eq: tenantId } },
      externalRefNormalized: { $eq: ref },
    },
    select: ['id', 'processingStatus', 'externalRefNormalized', 'receivedBankCodeNormalized', 'receivedAccountNumberNormalized', 'editHistory', 'externalRefAliases'],
  } as any);
  const normalizedBank = normalizeBankCode(bankCode);
  const normalizedAccount = normalizeAccountNumber(accountNumber);
  const sameAccount = (rows || []).find((payment: any) =>
    (!payment.receivedBankCodeNormalized || payment.receivedBankCodeNormalized === normalizedBank)
    && (!payment.receivedAccountNumberNormalized || payment.receivedAccountNumberNormalized === normalizedAccount));
  if (sameAccount) {
    return {
      kind: sameAccount.processingStatus === 'cancelled' ? 'cancelled_payment' : 'duplicate',
      payment: sameAccount,
    };
  }
  return { kind: '', payment: null };
}

async function detectHistoricalReference(tenantId: number, row: any) {
  const ref = normalizeExternalRef(row.externalRef);
  if (!ref) return [];
  const rows = await strapi.db.query(PAYMENT_UID).findMany({
    where: { tenant: { id: { $eq: tenantId } } },
    select: ['id', 'externalRefAliases'],
  } as any);
  return (rows || []).filter((payment: any) => Array.isArray(payment.externalRefAliases) && payment.externalRefAliases.includes(ref));
}

async function detectPossibleManualDuplicate(tenantId: number, learnerId: number | null, row: any, accountNumber: string) {
  if (row.externalRef || !learnerId || !row.transactionDate || !row.creditAmount) return [];
  const transactionDate = new Date(row.transactionDate);
  const start = new Date(transactionDate.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const end = new Date(transactionDate.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const payments = await strapi.db.query(PAYMENT_UID).findMany({
    where: {
      tenant: { id: { $eq: tenantId } },
      learner: { id: { $eq: learnerId } },
      amount: { $eq: row.creditAmount },
      paymentDate: { $between: [start, end] },
      processingStatus: { $ne: 'cancelled' },
    },
    select: ['id', 'externalRef', 'receivedAccountNumberNormalized'],
  } as any);
  const normalizedAccount = normalizeAccountNumber(accountNumber);
  return (payments || []).filter((payment: any) =>
    !payment.externalRef && (!payment.receivedAccountNumberNormalized || payment.receivedAccountNumberNormalized === normalizedAccount));
}

async function analyzeRow(tenantId: number, parsed: any, row: any, learnerCodes: string[], learnersByCode: Map<string, any>, profileId: number | null, excludeStatementId: number | null = null) {
  const transactionKey = makeTransactionKey(tenantId, parsed.bankCode, parsed.accountNumber, row);
  const base = {
    ...row,
    transactionKey,
    bankCode: parsed.bankCode,
    accountNumberSnapshot: parsed.accountNumber,
    receivedPaymentProfileId: profileId,
    selected: false,
    learnerId: null,
    learner: null,
    learnerCode: '',
    learnerName: '',
    debtAmount: 0,
    differenceAmount: row.creditAmount || 0,
    matchResult: 'needs_review',
    warning: '',
    warningMessage: '',
    existingPaymentId: null,
  };
  if (row.debitAmount > 0 && row.creditAmount <= 0) {
    return { ...base, matchResult: 'debit_ignored', warningMessage: resultMessage('debit_ignored') };
  }
  if (row.creditAmount <= 0) return { ...base, matchResult: 'invalid', warningMessage: resultMessage('invalid') };

  const existingStatement = await strapi.db.query(TRANSACTION_UID).findOne({
    where: {
      tenant: { id: { $eq: tenantId } },
      transactionKey: { $eq: transactionKey },
      ...(excludeStatementId ? { id: { $ne: excludeStatementId } } : {}),
    },
    populate: { payment: { select: ['id', 'code'] } },
  } as any);
  if (existingStatement?.id) {
    return {
      ...base,
      matchResult: 'duplicate',
      warning: existingStatement.processingStatus === 'pending' ? 'Giao dịch đã tồn tại trong danh sách đối soát.' : 'Giao dịch đã từng được xử lý.',
      warningMessage: resultMessage('duplicate'),
      existingPaymentId: existingStatement.payment?.id || null,
      existingStatementId: existingStatement.id,
    };
  }

  const duplicate = await findPaymentDuplicate(tenantId, row, parsed.bankCode, parsed.accountNumber);
  if (duplicate.payment?.id) {
    return {
      ...base,
      matchResult: duplicate.kind,
      warningMessage: resultMessage(duplicate.kind),
      existingPaymentId: duplicate.payment.id,
      warning: duplicate.kind === 'cancelled_payment'
        ? 'Mã tham chiếu thuộc Payment đã hủy. Cần xác nhận giao dịch thay thế.'
        : 'Mã tham chiếu đã được ghi nhận trong quản lý thu tiền.',
    };
  }
  if (!row.externalRef) {
    base.matchResult = 'missing_reference';
    base.warningMessage = resultMessage('missing_reference');
  }

  const fromFile = text(row.learnerCodeFromFile).toUpperCase();
  const candidates = Array.from(new Set([
    ...(fromFile ? [fromFile] : []),
    ...extractLearnerCandidates(row.description, learnerCodes),
  ])).filter((code) => learnersByCode.has(code));
  if (candidates.length !== 1) {
    return {
      ...base,
      matchResult: candidates.length > 1 ? 'multiple_learners' : 'unidentified',
      detectedLearnerCode: candidates[0] || '',
      warningMessage: resultMessage(candidates.length > 1 ? 'multiple_learners' : 'unidentified'),
      warning: fromFile && !learnersByCode.has(fromFile) ? `Mã HS trong file (${fromFile}) không tồn tại trong tenant.` : base.warning,
    };
  }

  const learner = learnersByCode.get(candidates[0]);
  const debt = await getLearnerDebt(tenantId, Number(learner.id));
  const debtAmount = roundMoney(Number(debt?.summary?.totalRemaining || 0));
  const differenceAmount = roundMoney(row.creditAmount - debtAmount);
  Object.assign(base, {
    learnerId: Number(learner.id),
    learner: { id: Number(learner.id), code: learner.code, name: learner.fullName },
    detectedLearnerCode: learner.code,
    learnerCode: learner.code,
    learnerName: learner.fullName,
    debtAmount,
    differenceAmount,
  });

  const historical = await detectHistoricalReference(tenantId, row);
  if (historical.length) {
    return { ...base, matchResult: 'needs_review', warningMessage: 'Mã tham chiếu từng xuất hiện trong lịch sử chỉnh sửa', existingPaymentId: historical[0]?.id || null };
  }
  if (!row.externalRef) {
    const similar = await detectPossibleManualDuplicate(tenantId, Number(learner.id), row, parsed.accountNumber);
    if (similar.length) {
      return {
        ...base,
        matchResult: 'manual_duplicate_suspected',
        warningMessage: resultMessage('manual_duplicate_suspected'),
        warning: 'Có giao dịch thủ công gần ngày, cùng học sinh và số tiền nhưng chưa có mã tham chiếu.',
        existingPaymentId: similar[0]?.id || null,
      };
    }
    return { ...base, warningMessage: resultMessage('missing_reference') };
  }
  if (debtAmount <= 0) return { ...base, matchResult: 'no_debt', warningMessage: resultMessage('no_debt') };
  if (differenceAmount < 0) return { ...base, matchResult: 'underpaid', warningMessage: resultMessage('underpaid') };
  if (differenceAmount > 0) return { ...base, matchResult: 'overpaid', warningMessage: resultMessage('overpaid') };
  return { ...base, matchResult: 'matched', warningMessage: resultMessage('matched') };
}

export async function previewBankStatement(params: {
  tenantId: number;
  file: UploadedFileLike;
  importedBy: string;
  paymentProfileId?: number | null;
  uploadedById?: number | null;
}) {
  const parsed = await parseTechcombankStatement(params.file);
  const profiles = await listMatchingProfiles(params.tenantId, parsed.bankCode, parsed.accountNumber);
  const selectedProfileId = params.paymentProfileId
    ? Number(params.paymentProfileId)
    : (profiles.length === 1 ? Number(profiles[0].id) : null);
  const selectedProfile = profiles.find((profile: any) => Number(profile.id) === selectedProfileId) || null;
  const learners = await strapi.db.query(LEARNER_UID).findMany({
    where: { tenant: { id: { $eq: params.tenantId } } },
    select: ['id', 'code', 'fullName'],
  } as any);
  const learnersByCode = new Map<string, any>();
  for (const learner of learners || []) learnersByCode.set(text(learner.code).toUpperCase(), learner);
  const learnerCodes = Array.from(learnersByCode.keys());

  const rows = [];
  for (const row of parsed.rows) {
    rows.push(await analyzeRow(params.tenantId, parsed, row, learnerCodes, learnersByCode, selectedProfile?.id || null));
  }

  const learnerMatched = new Map<number, number>();
  for (const row of rows) {
    if (row.matchResult !== 'matched') continue;
    const count = (learnerMatched.get(row.learnerId) || 0) + 1;
    learnerMatched.set(row.learnerId, count);
    if (count === 1) row.selected = true;
    else {
      row.selected = false;
      row.matchResult = 'needs_review';
      row.warningMessage = 'Nhiều giao dịch cùng học sinh có thể gạch trùng công nợ.';
    }
  }

  const token = crypto.randomUUID();
  PREVIEW_STORE.set(token, {
    tenantId: params.tenantId,
    importedBy: params.importedBy,
    uploadedById: params.uploadedById || null,
    parsed,
    selectedProfileId: selectedProfile?.id || null,
    rows,
    createdAt: Date.now(),
    expiresAt: Date.now() + 30 * 60 * 1000,
  });
  return {
    previewToken: token,
    fileName: parsed.fileName,
    fileHash: parsed.fileHash,
    sheetName: parsed.sheetName,
    headerRow: parsed.headerRow,
    bank: {
      bankName: parsed.bankName,
      bankCode: parsed.bankCode,
      accountNumber: parsed.accountNumber,
      accountName: parsed.accountName,
    },
    period: { from: parsed.statementFrom, to: parsed.statementTo },
    profiles,
    selectedPaymentProfileId: selectedProfile?.id || null,
    profileRequired: !selectedProfile,
    rows,
    summary: {
      ...parsed.summary,
      selectedCount: rows.filter((row) => row.selected).length,
      selectedAmount: rows.filter((row) => row.selected).reduce((sum, row) => sum + row.creditAmount, 0),
      matchedCount: rows.filter((row) => row.matchResult === 'matched').length,
      needsReviewCount: rows.filter((row) => row.matchResult !== 'matched' && row.matchResult !== 'debit_ignored' && row.matchResult !== 'duplicate').length,
    },
  };
}

export async function saveBankStatementPreview(params: {
  tenantId: number;
  previewToken: string;
  paymentProfileId: number;
  userLabel: string;
}) {
  const entry = PREVIEW_STORE.get(params.previewToken);
  if (!entry || entry.tenantId !== params.tenantId) throw new Error('Preview không còn hợp lệ');
  if (Date.now() > entry.expiresAt) {
    PREVIEW_STORE.delete(params.previewToken);
    throw new Error('Preview đã hết hạn');
  }
  const profileRows = await listMatchingProfiles(params.tenantId, entry.parsed.bankCode, entry.parsed.accountNumber);
  const profile = profileRows.find((row: any) => Number(row.id) === Number(params.paymentProfileId));
  if (!profile?.id) throw new Error('Payment Profile không khớp tài khoản trong sao kê');

  const tenant = await strapi.db.query(TENANT_UID).findOne({
    where: { id: params.tenantId },
    select: ['id', 'code', 'storageDefaultConfigId'],
  } as any);
  if (!tenant?.id) throw new Error('Không tìm thấy tenant');

  let originalFile = await strapi.db.query(FILE_ASSET_UID).findOne({
    where: {
      tenant: { id: { $eq: params.tenantId } },
      moduleKey: 'bank-statements',
      checksum: { $eq: entry.parsed.fileHash },
      status: { $eq: 'ACTIVE' },
    },
  } as any);
  if (!originalFile?.id) {
    originalFile = await storageService.uploadLocalFile({
      tenant,
      file: {
        buffer: entry.parsed.fileBuffer,
        originalFilename: entry.parsed.fileName,
        mimetype: entry.parsed.contentType,
        type: entry.parsed.contentType,
        size: entry.parsed.fileSize,
      },
      moduleKey: 'bank-statements',
      entityType: 'bank-statement-batch',
      uploadedBy: entry.uploadedById || null,
      isPublic: false,
      metadata: {
        fileHash: entry.parsed.fileHash,
        source: 'techcombank',
        bankCode: entry.parsed.bankCode,
        accountNumber: entry.parsed.accountNumber,
      },
    });
  }

  return await strapi.db.connection.transaction(async (trx: any) => {
    const existingBatch = await strapi.db.query(BATCH_UID).findOne({
      where: {
        tenant: { id: { $eq: params.tenantId } },
        fileHash: { $eq: entry.parsed.fileHash },
      },
      populate: { transactions: true },
      transacting: trx,
    } as any);
    if (existingBatch?.id) return existingBatch;

    const code = `BS-${params.tenantId}-${entry.parsed.fileHash.slice(0, 12).toUpperCase()}`;
    const batch = await strapi.db.query(BATCH_UID).create({
      data: {
        code,
        fileName: entry.parsed.fileName,
        fileHash: entry.parsed.fileHash,
        bankName: entry.parsed.bankName,
        bankCode: entry.parsed.bankCode,
        accountNumberSnapshot: entry.parsed.accountNumber,
        accountNameSnapshot: entry.parsed.accountName,
        statementFrom: entry.parsed.statementFrom,
        statementTo: entry.parsed.statementTo,
        currency: entry.parsed.currency,
        status: 'saved',
        importedBy: params.userLabel,
        importedAt: new Date().toISOString(),
        summary: entry.parsed.summary,
        receivedPaymentProfile: profile.id,
        originalFile: originalFile.id,
        originalFileStored: true,
        tenant: params.tenantId,
      },
      transacting: trx,
    } as any);

    for (const row of entry.rows) {
      const existing = await strapi.db.query(TRANSACTION_UID).findOne({
        where: {
          tenant: { id: { $eq: params.tenantId } },
          transactionKey: { $eq: row.transactionKey },
        },
        transacting: trx,
      } as any);
      if (existing?.id) continue;
      await strapi.db.query(TRANSACTION_UID).create({
        data: {
          transactionKey: row.transactionKey,
          rowNumber: row.rowNumber,
          requestDate: row.requestDate,
          transactionDate: row.transactionDate,
          externalRef: row.externalRef || null,
          externalRefNormalized: normalizeExternalRef(row.externalRef) || null,
          description: row.description,
          learnerCodeFromFile: row.learnerCodeFromFile,
          detectedLearnerCode: row.detectedLearnerCode,
          creditAmount: row.creditAmount,
          debitAmount: row.debitAmount,
          bankCode: row.bankCode,
          accountNumberSnapshot: row.accountNumberSnapshot,
          debtAmount: row.debtAmount,
          differenceAmount: row.differenceAmount,
          matchResult: row.matchResult,
          processingStatus: row.matchResult === 'not_fee' ? 'ignored' : 'pending',
          selected: Boolean(row.selected),
          warning: [row.warning, row.warningMessage].filter(Boolean).join(' | ') || null,
          audit: [{ at: new Date().toISOString(), action: 'imported', by: params.userLabel, batch: batch.id }],
          batch: batch.id,
          learner: row.learnerId || null,
          payment: row.existingPaymentId || null,
          receivedPaymentProfile: profile.id,
          tenant: params.tenantId,
        },
        transacting: trx,
      } as any);
    }
    await strapi.db.query(FILE_ASSET_UID).update({
      where: { id: originalFile.id },
      data: { entityId: String(batch.id) },
      transacting: trx,
    } as any);
    return batch;
  });
}

function mapTransaction(row: any) {
  return {
    id: Number(row.id),
    rowNumber: Number(row.rowNumber || 0),
    transactionDate: row.transactionDate,
    externalRef: text(row.externalRef),
    description: text(row.description),
    learnerCode: text(row.detectedLearnerCode || row.learner?.code),
    learnerName: text(row.learner?.fullName),
    learnerId: Number(row.learner?.id || 0) || null,
    receivedPaymentProfileId: Number(row.receivedPaymentProfile?.id || 0) || null,
    creditAmount: Number(row.creditAmount || 0),
    debitAmount: Number(row.debitAmount || 0),
    debtAmount: Number(row.debtAmount || 0),
    differenceAmount: Number(row.differenceAmount || 0),
    matchResult: text(row.matchResult) || 'needs_review',
    processingStatus: text(row.processingStatus) || 'pending',
    selected: row.selected === true,
    warning: text(row.warning),
    paymentId: row.payment?.id || null,
    batchId: row.batch?.id || null,
  };
}

export async function listPendingStatements(tenantId: number, query: Record<string, unknown> = {}) {
  const page = Math.max(1, Number(query.page || 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize || 50) || 50));
  const where: any = {
    tenant: { id: { $eq: tenantId } },
    processingStatus: { $in: ['pending', 'selected', 'failed', 'restored', 'ignored'] },
  };
  const matchResult = text(query.matchResult);
  if (matchResult) where.matchResult = { $eq: matchResult };
  const keyword = text(query.q).toLowerCase();
  const [rows, total] = await Promise.all([
    strapi.db.query(TRANSACTION_UID).findMany({
      where,
      populate: {
        learner: { select: ['id', 'code', 'fullName'] },
        payment: { select: ['id', 'code'] },
        batch: { select: ['id', 'fileName'] },
        receivedPaymentProfile: { select: ['id'] },
      },
      orderBy: [{ transactionDate: 'desc' }, { id: 'desc' }],
      offset: (page - 1) * pageSize,
      limit: pageSize,
    } as any),
    strapi.db.query(TRANSACTION_UID).count({ where } as any),
  ]);
  const mapped = (rows || []).map(mapTransaction);
  return {
    rows: keyword ? mapped.filter((row) => `${row.externalRef} ${row.description} ${row.learnerCode} ${row.learnerName}`.toLowerCase().includes(keyword)) : mapped,
    pagination: { page, pageSize, total: keyword ? mapped.length : total },
  };
}

export async function listBankStatementBatches(tenantId: number, query: Record<string, unknown> = {}) {
  const page = Math.max(1, Number(query.page || 1) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(query.pageSize || 20) || 20));
  const [rows, total] = await Promise.all([
    strapi.db.query(BATCH_UID).findMany({
      where: { tenant: { id: { $eq: tenantId } } },
      populate: {
        originalFile: { select: ['id', 'originalName', 'status', 'isDeleted'] },
        transactions: { select: ['id', 'creditAmount', 'matchResult', 'processingStatus'] },
      },
      orderBy: [{ importedAt: 'desc' }, { id: 'desc' }],
      offset: (page - 1) * pageSize,
      limit: pageSize,
    } as any),
    strapi.db.query(BATCH_UID).count({ where: { tenant: { id: { $eq: tenantId } } } } as any),
  ]);
  return {
    rows: (rows || []).map((row: any) => ({
      id: row.id,
      code: row.code,
      fileName: row.fileName,
      bankName: row.bankName,
      accountNumber: row.accountNumberSnapshot,
      periodFrom: row.statementFrom,
      periodTo: row.statementTo,
      status: row.status,
      summary: {
        ...(row.summary || {}),
        creditCount: Number((row.transactions || []).filter((item: any) => Number(item.creditAmount || 0) > 0).length),
        confirmedCount: Number((row.transactions || []).filter((item: any) => ['confirmed', 'linked'].includes(item.processingStatus)).length),
        pendingCount: Number((row.transactions || []).filter((item: any) => ['pending', 'selected', 'failed', 'restored'].includes(item.processingStatus)).length),
        duplicateCount: Number((row.transactions || []).filter((item: any) => item.matchResult === 'duplicate').length),
        notFeeCount: Number((row.transactions || []).filter((item: any) => item.matchResult === 'not_fee').length),
      },
      importedBy: row.importedBy,
      importedAt: row.importedAt,
      originalFileId: row.originalFile?.id || null,
      originalFileStored: row.originalFileStored === true,
      originalFileAvailable: row.originalFile?.id && row.originalFile?.status === 'ACTIVE' && row.originalFile?.isDeleted !== true,
    })),
    pagination: { page, pageSize, total },
  };
}

export async function getBankStatementBatchDetail(tenantId: number, batchId: number) {
  const batch = await strapi.db.query(BATCH_UID).findOne({
    where: { id: batchId, tenant: { id: { $eq: tenantId } } },
    populate: {
      originalFile: { select: ['id', 'originalName', 'status', 'isDeleted'] },
      transactions: {
        populate: {
          learner: { select: ['id', 'code', 'fullName'] },
          payment: { select: ['id', 'code'] },
        },
      },
    },
  } as any);
  if (!batch?.id) throw new Error('Không tìm thấy đợt import');
  const transactions = (batch.transactions || []).map(mapTransaction);
  const credits = transactions.filter((row) => Number(row.creditAmount || 0) > 0);
  return {
    id: batch.id,
    code: batch.code,
    fileName: batch.fileName,
    bankName: batch.bankName,
    bankCode: batch.bankCode,
    accountNumber: batch.accountNumberSnapshot,
    accountName: batch.accountNameSnapshot,
    periodFrom: batch.statementFrom,
    periodTo: batch.statementTo,
    importedBy: batch.importedBy,
    importedAt: batch.importedAt,
    status: batch.status,
    summary: {
      ...(batch.summary || {}),
      creditCount: credits.length,
      confirmedCount: transactions.filter((row) => ['confirmed', 'linked'].includes(row.processingStatus)).length,
      pendingCount: transactions.filter((row) => ['pending', 'selected', 'failed', 'restored'].includes(row.processingStatus)).length,
      duplicateCount: transactions.filter((row) => row.matchResult === 'duplicate').length,
      notFeeCount: transactions.filter((row) => row.matchResult === 'not_fee').length,
    },
    originalFileId: batch.originalFile?.id || null,
    originalFileStored: batch.originalFileStored === true,
    originalFileAvailable: batch.originalFile?.id && batch.originalFile?.status === 'ACTIVE' && batch.originalFile?.isDeleted !== true,
    transactions,
  };
}

export async function selectStatementTransactions(tenantId: number, ids: number[], selected: boolean) {
  if (!ids.length) return;
  for (const id of ids) {
    await strapi.db.query(TRANSACTION_UID).update({
      where: {
        id,
        tenant: { id: { $eq: tenantId } },
        processingStatus: { $in: ['pending', 'selected', 'failed', 'restored'] },
      },
      data: { selected },
    } as any);
  }
}

export async function markStatementNotFee(tenantId: number, transactionId: number, reason: string, userLabel: string) {
  const row = await strapi.db.query(TRANSACTION_UID).findOne({
    where: { id: transactionId, tenant: { id: { $eq: tenantId } } },
    select: ['id', 'audit', 'processingStatus'],
  } as any);
  if (!row?.id) throw new Error('Không tìm thấy giao dịch sao kê');
  if (['confirmed', 'linked'].includes(row.processingStatus)) throw new Error('Giao dịch đã xử lý không thể đổi trạng thái');
  await strapi.db.query(TRANSACTION_UID).update({
    where: { id: row.id },
    data: {
      processingStatus: 'ignored',
      matchResult: 'not_fee',
      selected: false,
      warning: text(reason),
      audit: [...(Array.isArray(row.audit) ? row.audit : []), { at: new Date().toISOString(), by: userLabel, action: 'marked_not_fee', reason }],
    },
  } as any);
}

export async function restoreStatementTransaction(tenantId: number, transactionId: number, userLabel: string) {
  const row = await getStatementForConfirm(tenantId, transactionId);
  if (!row?.id) throw new Error('Không tìm thấy giao dịch sao kê');
  if (row.processingStatus !== 'ignored') throw new Error('Chỉ giao dịch đã phân loại không thuộc học phí mới có thể đưa trở lại');
  await strapi.db.query(TRANSACTION_UID).update({
    where: { id: row.id },
    data: {
      processingStatus: 'restored',
      matchResult: 'needs_review',
      warning: 'Đã đưa trở lại danh sách chờ để đối chiếu.',
      selected: false,
      audit: [...(Array.isArray(row.audit) ? row.audit : []), { at: new Date().toISOString(), by: userLabel, action: 'restored_to_pending' }],
    },
  } as any);
}

export async function recheckStatementTransaction(tenantId: number, transactionId: number, userLabel: string) {
  const row = await strapi.db.query(TRANSACTION_UID).findOne({
    where: { id: transactionId, tenant: { id: { $eq: tenantId } } },
    populate: {
      batch: { select: ['id', 'bankCode', 'accountNumberSnapshot'] },
      receivedPaymentProfile: { select: ['id'] },
    },
  } as any);
  if (!row?.id) throw new Error('Không tìm thấy giao dịch sao kê');
  if (['confirmed', 'linked', 'ignored'].includes(text(row.processingStatus))) {
    throw new Error('Giao dịch đã kết thúc xử lý không thể đối chiếu lại');
  }
  const learners = await strapi.db.query(LEARNER_UID).findMany({
    where: { tenant: { id: { $eq: tenantId } } },
    select: ['id', 'code', 'fullName'],
  } as any);
  const learnersByCode = new Map<string, any>();
  for (const learner of learners || []) learnersByCode.set(text(learner.code).toUpperCase(), learner);
  const parsed = {
    bankCode: text(row.bankCode || row.batch?.bankCode) || 'TCB',
    accountNumber: text(row.accountNumberSnapshot || row.batch?.accountNumberSnapshot),
  };
  const result = await analyzeRow(tenantId, parsed, row, Array.from(learnersByCode.keys()), learnersByCode, relationId(row.receivedPaymentProfile), Number(row.id));
  await strapi.db.query(TRANSACTION_UID).update({
    where: { id: row.id },
    data: {
      learner: result.learnerId || null,
      detectedLearnerCode: result.detectedLearnerCode || '',
      debtAmount: result.debtAmount,
      differenceAmount: result.differenceAmount,
      matchResult: result.matchResult,
      processingStatus: 'pending',
      warning: [result.warning, result.warningMessage].filter(Boolean).join(' | ') || null,
      selected: result.matchResult === 'matched',
      audit: [...(Array.isArray(row.audit) ? row.audit : []), { at: new Date().toISOString(), by: userLabel, action: 'rechecked', matchResult: result.matchResult }],
    },
  } as any);
  return { id: row.id, ...result };
}

async function getStatementForConfirm(tenantId: number, transactionId: number) {
  return await strapi.db.query(TRANSACTION_UID).findOne({
    where: { id: transactionId, tenant: { id: { $eq: tenantId } } },
    populate: {
      learner: { select: ['id', 'code', 'fullName'] },
      batch: { select: ['id', 'code'] },
      receivedPaymentProfile: { select: ['id'] },
    },
  } as any);
}

async function confirmOneStatement(tenantId: number, transactionId: number, userLabel: string) {
  const row = await getStatementForConfirm(tenantId, transactionId);
  if (!row?.id) throw new Error('Không tìm thấy giao dịch sao kê');
  if (!['pending', 'selected', 'failed', 'restored'].includes(text(row.processingStatus))) {
    throw new Error('Giao dịch không còn ở trạng thái chờ');
  }
  if (!row.learner?.id) throw new Error('Giao dịch chưa nhận diện học sinh');
  if (!row.externalRefNormalized) throw new Error('Giao dịch thiếu mã tham chiếu');
  if (!row.receivedPaymentProfile?.id) throw new Error('Giao dịch chưa xác định Payment Profile');
  const debt = await getLearnerDebt(tenantId, Number(row.learner.id));
  const debtAmount = roundMoney(Number(debt?.summary?.totalRemaining || 0));
  const amount = roundMoney(Number(row.creditAmount || 0));
  if (amount <= 0 || debtAmount <= 0 || Math.abs(amount - debtAmount) >= 0.000001) {
    throw new Error('Công nợ đã thay đổi hoặc không còn khớp toàn bộ sau preview');
  }
  const allocations = (debt.items || [])
    .filter((item: any) => item.allocatable && Number(item.remaining) > 0)
    .map((item: any) => ({ feeItemId: Number(item.id), amount: Number(item.remaining) }));
  if (roundMoney(allocations.reduce((sum: number, item: any) => sum + item.amount, 0)) !== amount) {
    throw new Error('Phương án phân bổ không còn khớp công nợ hiện tại');
  }

  const payment = await createManualPayment({
    tenantId,
    learnerId: Number(row.learner.id),
    amount,
    paymentDate: row.transactionDate,
    method: 'transfer',
    externalRef: row.externalRef,
    transferContent: row.description,
    note: `Import sao kê ${row.batch?.code || row.batch?.id || ''}`,
    allocations,
    recordedBy: userLabel,
    receivedPaymentProfileId: row.receivedPaymentProfile.id,
    replacementForPaymentId: null,
    idempotencyKey: `bank-statement:${row.transactionKey}`,
    source: 'bank_statement',
    afterCreated: async (paymentId, trx) => {
      await strapi.db.query(TRANSACTION_UID).update({
        where: { id: row.id },
        data: {
          payment: paymentId,
          processingStatus: 'confirmed',
          selected: false,
          debtAmount,
          differenceAmount: 0,
          matchResult: 'matched',
          audit: [...(Array.isArray(row.audit) ? row.audit : []), { at: new Date().toISOString(), by: userLabel, action: 'confirmed', paymentId }],
        },
        transacting: trx,
      } as any);
    },
  });
  return { transactionId: row.id, paymentId: payment.id, success: true };
}

export async function confirmStatementTransactions(tenantId: number, transactionIds: number[], userLabel: string) {
  const uniqueIds = Array.from(new Set(transactionIds.map(Number).filter((id) => Number.isInteger(id) && id > 0)));
  const results = [];
  for (const transactionId of uniqueIds) {
    try {
      results.push(await confirmOneStatement(tenantId, transactionId, userLabel));
    } catch (error: any) {
      try {
        const row = await getStatementForConfirm(tenantId, transactionId);
        if (row?.id && !['confirmed', 'linked', 'ignored'].includes(text(row.processingStatus))) {
          await strapi.db.query(TRANSACTION_UID).update({
            where: { id: row.id },
            data: {
              processingStatus: 'failed',
              selected: false,
              matchResult: 'needs_review',
              warning: text(error?.message),
              audit: [...(Array.isArray(row.audit) ? row.audit : []), { at: new Date().toISOString(), by: userLabel, action: 'confirm_failed', error: text(error?.message) }],
            },
          } as any);
        }
      } catch {
        // Preserve the original per-row result.
      }
      results.push({ transactionId, success: false, message: text(error?.message || 'Không thể ghi nhận giao dịch') });
    }
  }
  return {
    confirmed: results.filter((item) => item.success).length,
    failed: results.filter((item) => !item.success).length,
    results,
  };
}

export async function processStatementTransactionManually(params: {
  tenantId: number;
  transactionId: number;
  paymentId: number;
  userLabel: string;
}) {
  const [statement, payment] = await Promise.all([
    getStatementForConfirm(params.tenantId, params.transactionId),
    strapi.db.query(PAYMENT_UID).findOne({
      where: { id: params.paymentId, tenant: { id: { $eq: params.tenantId } } },
      select: ['id'],
    } as any),
  ]);
  if (!statement?.id || !payment?.id) throw new Error('Không tìm thấy giao dịch hoặc Payment');
  const audit = Array.isArray(statement.audit) ? statement.audit : [];
  await strapi.db.query(TRANSACTION_UID).update({
    where: { id: statement.id },
    data: {
      payment: payment.id,
      processingStatus: 'linked',
      matchResult: 'duplicate',
      selected: false,
      audit: [...audit, { at: new Date().toISOString(), by: params.userLabel, action: 'linked_existing_payment', paymentId: payment.id }],
    },
  } as any);
  return getStatementForConfirm(params.tenantId, params.transactionId);
}

export async function processStatementTransactionWithPayment(params: {
  tenantId: number;
  transactionId: number;
  learnerId: number;
  allocations: Array<{ feeItemId: number; amount: number }>;
  note: string;
  userLabel: string;
}) {
  const row = await getStatementForConfirm(params.tenantId, params.transactionId);
  if (!row?.id) throw new Error('Không tìm thấy giao dịch sao kê');
  if (!['pending', 'selected', 'failed', 'restored'].includes(text(row.processingStatus))) {
    throw new Error('Giao dịch sao kê không còn ở trạng thái chờ');
  }
  if (!row.receivedPaymentProfile?.id) throw new Error('Giao dịch sao kê chưa xác định Payment Profile');
  const learner = await strapi.db.query(LEARNER_UID).findOne({
    where: { id: params.learnerId, tenant: { id: { $eq: params.tenantId } } },
    select: ['id'],
  } as any);
  if (!learner?.id) throw new Error('Học viên không thuộc tenant hiện tại');

  return await createManualPayment({
    tenantId: params.tenantId,
    learnerId: params.learnerId,
    amount: Number(row.creditAmount || 0),
    paymentDate: row.transactionDate,
    method: 'transfer',
    externalRef: row.externalRef,
    transferContent: row.description,
    note: text(params.note),
    allocations: params.allocations,
    recordedBy: params.userLabel,
    idempotencyKey: `bank-statement-manual:${row.transactionKey}`,
    receivedPaymentProfileId: row.receivedPaymentProfile.id,
    replacementForPaymentId: null,
    source: 'bank_statement',
    afterCreated: async (paymentId, trx) => {
      await strapi.db.query(TRANSACTION_UID).update({
        where: { id: row.id },
        data: {
          payment: paymentId,
          learner: params.learnerId,
          processingStatus: 'confirmed',
          selected: false,
          audit: [...(Array.isArray(row.audit) ? row.audit : []), {
            at: new Date().toISOString(),
            by: params.userLabel,
            action: 'processed_with_collection_modal',
            paymentId,
          }],
        },
        transacting: trx,
      } as any);
    },
  });
}
