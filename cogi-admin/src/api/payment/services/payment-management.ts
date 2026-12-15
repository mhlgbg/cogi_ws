const PAYMENT_UID = 'api::payment.payment';
const PAYMENT_ALLOCATION_UID = 'api::payment-allocation.payment-allocation';
const FEE_ITEM_UID = 'api::fee-item.fee-item';
const LEARNER_UID = 'api::learner.learner';
const FEE_SHEET_UID = 'api::fee-sheet.fee-sheet';
const PAYMENT_PROFILE_UID = 'api::payment-profile.payment-profile';
const TENANT_CONFIG_UID = 'api::tenant-config.tenant-config';
const {
  normalizeExternalRef,
  normalizeBankCode,
  normalizeAccountNumber,
  buildIdempotencyFingerprint,
  assertEditablePaymentFields,
} = require('./payment-integrity');

function text(value: unknown) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function positiveMoney(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? roundMoney(parsed) : NaN;
}


async function resolveReceivedAccount(tenantId: number | string, profileId: unknown) {
  const numericProfileId = Number(profileId);
  if (!Number.isInteger(numericProfileId) || numericProfileId <= 0) return null;
  return await strapi.db.query(PAYMENT_PROFILE_UID).findOne({
    where: {
      id: numericProfileId,
      tenant: { id: { $eq: tenantId } },
      isActive: true,
    },
  } as any);
}

async function resolveDefaultFeeCollectionProfile(tenantId: number | string) {
  const config = await strapi.db.query(TENANT_CONFIG_UID).findOne({
    where: { tenant: { id: { $eq: tenantId } }, key: { $eq: 'fee_lookup' } },
  } as any);
  const json = config?.jsonContent && typeof config.jsonContent === 'object' ? config.jsonContent : {};
  const profileId = Number(json.paymentProfileId || 0);
  if (!profileId) return null;
  return await resolveReceivedAccount(tenantId, profileId);
}

function relationId(value: any): number | null {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? value : null;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }
  if (value?.id) return relationId(value.id);
  return null;
}

function isPostgresClient() {
  const client = String(strapi.db?.connection?.client?.config?.client || '').toLowerCase();
  return client.includes('pg');
}

async function advisoryLock(trx: any, tenantId: number | string, key: string) {
  if (isPostgresClient()) {
    await trx.raw('select pg_advisory_xact_lock(hashtext(?), hashtext(?))', [String(tenantId), key]);
  }
}

async function getActivePaidAmount(feeItemId: number, transacting?: any) {
  const rows = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: {
      feeItem: { id: { $eq: feeItemId } },
      status: { $ne: 'reversed' },
    },
    select: ['amount'],
    ...(transacting ? { transacting } : {}),
  } as any);
  return roundMoney((rows || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0));
}

async function refreshFeeItemStatus(feeItemId: number, transacting: any) {
  const feeItem = await strapi.db.query(FEE_ITEM_UID).findOne({
    where: { id: feeItemId },
    select: ['id', 'amount'],
    transacting,
  } as any);
  if (!feeItem?.id) return;
  const paid = await getActivePaidAmount(feeItemId, transacting);
  const amount = roundMoney(Number(feeItem.amount || 0));
  const status = paid <= 0 ? 'unpaid' : (paid < amount ? 'partial' : 'paid');
  await strapi.db.query(FEE_ITEM_UID).update({
    where: { id: feeItemId },
    data: { feeItemPaymentStatus: status },
    transacting,
  } as any);
}

async function refreshPaymentProcessingStatus(paymentId: number, transacting: any) {
  const payment = await strapi.db.query(PAYMENT_UID).findOne({
    where: { id: paymentId },
    select: ['id', 'amount', 'processingStatus'],
    populate: { learner: { select: ['id'] } },
    transacting,
  } as any);
  if (!payment?.id) return;
  if (payment.processingStatus === 'cancelled') return;
  const allocations = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: {
      payment: { id: { $eq: paymentId } },
      status: { $ne: 'reversed' },
    },
    select: ['amount'],
    transacting,
  } as any);
  const allocated = roundMoney((allocations || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0));
  const learnerId = relationId(payment.learner);
  let processingStatus = 'received';
  if (learnerId) processingStatus = allocated <= 0 ? 'unallocated' : (allocated >= Number(payment.amount || 0) ? 'allocated' : 'identified');
  await strapi.db.query(PAYMENT_UID).update({
    where: { id: paymentId },
    data: { processingStatus },
    transacting,
  } as any);
}

function normalizeEditableDate(value: unknown) {
  const normalized = text(value);
  if (!normalized) return '';
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    throw Object.assign(new Error('paymentDate is invalid'), { status: 400, code: 'INVALID_PAYMENT_DATE' });
  }
  return date.toISOString();
}

function serializeBankSnapshot(payment: any) {
  return {
    profileId: relationId(payment?.receivedPaymentProfile),
    bankCode: text(payment?.receivedBankCodeSnapshot),
    bankName: text(payment?.receivedBankNameSnapshot),
    accountNumber: text(payment?.receivedAccountNumberSnapshot),
    accountHolder: text(payment?.receivedAccountHolderSnapshot),
  };
}

export async function getLearnerDebt(tenantId: number | string, learnerId: number) {
  const learner = await strapi.db.query(LEARNER_UID).findOne({
    where: {
      id: learnerId,
      tenant: { id: { $eq: tenantId } },
    },
    select: ['id', 'code', 'fullName'],
  } as any);
  if (!learner?.id) throw Object.assign(new Error('Learner not found'), { status: 404, code: 'LEARNER_NOT_FOUND' });

  const rows = await strapi.db.query(FEE_ITEM_UID).findMany({
    where: {
      tenant: { id: { $eq: tenantId } },
      learner: { id: { $eq: learnerId } },
      feeSheet: {
        feeSheetStatus: { $ne: 'draft' },
        isPubliclyPublished: true,
      },
    },
    populate: {
      feeSheet: { select: ['id', 'name', 'itemName', 'period', 'fromDate', 'feeSheetStatus', 'isPubliclyPublished'] },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  } as any);

  let totalAmount = 0;
  let totalPaid = 0;
  const items = [];
  for (const row of rows || []) {
    const amount = roundMoney(Number(row.amount || 0));
    const paid = await getActivePaidAmount(Number(row.id));
    const remaining = roundMoney(Math.max(0, amount - paid));
    const sheetStatus = text(row.feeSheet?.feeSheetStatus).toLowerCase();
    const published = row.feeSheet?.isPubliclyPublished === true;
    const allocatable = remaining > 0 && sheetStatus !== 'draft';
    totalAmount += amount;
    totalPaid += paid;
    items.push({
      id: Number(row.id),
      effectiveName: text(row.itemName) || text(row.feeSheet?.itemName) || text(row.feeSheet?.name),
      feeSheet: {
        id: relationId(row.feeSheet),
        name: text(row.feeSheet?.name),
        period: text(row.feeSheet?.period),
        status: sheetStatus || 'draft',
        isPubliclyPublished: published,
      },
      amount,
      paid,
      remaining,
      allocatable,
    });
  }

  const totalRemaining = roundMoney(Math.max(0, totalAmount - totalPaid));
  return {
    learner: { id: Number(learner.id), code: text(learner.code), name: text(learner.fullName) },
    items,
    summary: { totalAmount: roundMoney(totalAmount), totalPaid: roundMoney(totalPaid), totalRemaining },
  };
}

export async function createManualPayment(params: {
  tenantId: number | string;
  learnerId: number | null;
  amount: unknown;
  paymentDate: unknown;
  method: unknown;
  externalRef: unknown;
  transferContent: unknown;
  note: unknown;
  allocations: unknown[];
  recordedBy: string;
  idempotencyKey: unknown;
  receivedPaymentProfileId: unknown;
  replacementForPaymentId: unknown;
  source?: 'manual' | 'bank_statement' | 'other';
  afterCreated?: (paymentId: number, trx: any) => Promise<void>;
}) {
  const amount = positiveMoney(params.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw Object.assign(new Error('amount must be greater than 0'), { status: 400, code: 'INVALID_AMOUNT' });

  const method = text(params.method).toLowerCase();
  if (!['cash', 'transfer', 'other'].includes(method)) throw Object.assign(new Error('payment method is invalid'), { status: 400, code: 'INVALID_METHOD' });
  const paymentDate = params.paymentDate ? new Date(text(params.paymentDate)) : new Date();
  if (Number.isNaN(paymentDate.getTime())) throw Object.assign(new Error('paymentDate is invalid'), { status: 400, code: 'INVALID_PAYMENT_DATE' });
  const idempotencyKey = text(params.idempotencyKey).slice(0, 100);
  if (!idempotencyKey) throw Object.assign(new Error('idempotencyKey is required'), { status: 400, code: 'IDEMPOTENCY_KEY_REQUIRED' });

  const receivedProfile = params.receivedPaymentProfileId
    ? await resolveReceivedAccount(params.tenantId, params.receivedPaymentProfileId)
    : (method === 'transfer' ? await resolveDefaultFeeCollectionProfile(params.tenantId) : null);
  if (method === 'transfer' && !receivedProfile?.id) {
    throw Object.assign(new Error('A valid receiving payment profile is required for bank transfer'), { status: 400, code: 'RECEIVED_ACCOUNT_REQUIRED' });
  }

  const externalRefNormalized = normalizeExternalRef(params.externalRef);
  const receivedBankCodeSnapshot = receivedProfile ? text(receivedProfile.bankCode).toUpperCase() : null;
  const receivedBankNameSnapshot = receivedProfile ? text(receivedProfile.bankName) : null;
  const receivedAccountNumberSnapshot = receivedProfile ? text(receivedProfile.accountNumber) : null;
  const receivedAccountHolderSnapshot = receivedProfile ? text(receivedProfile.accountHolder) : null;
  const fingerprint = buildIdempotencyFingerprint({
    learnerId: params.learnerId,
    amount,
    paymentDate: paymentDate.toISOString(),
    method,
    externalRefNormalized,
    transferContent: text(params.transferContent),
    note: text(params.note),
    receivedPaymentProfileId: receivedProfile?.id || null,
    receivedAccountNumberSnapshot,
    allocations: (params.allocations || []).map((row: any) => ({
      feeItemId: Number(row?.feeItemId || row?.id),
      amount: roundMoney(Number(row?.amount || 0)),
    })).sort((left: any, right: any) => left.feeItemId - right.feeItemId),
  });

  return await strapi.db.connection.transaction(async (trx: any) => {
    await advisoryLock(trx, params.tenantId, `fee-payment-create:${params.learnerId || 'unidentified'}`);

    const existingIdempotent = await strapi.db.query(PAYMENT_UID).findOne({
      where: {
        tenant: { id: { $eq: params.tenantId } },
        idempotencyKey: { $eq: idempotencyKey },
      },
      populate: { learner: { select: ['id', 'code', 'fullName'] } },
      transacting: trx,
    } as any);
    if (existingIdempotent?.id) {
      if (existingIdempotent.idempotencyFingerprint && existingIdempotent.idempotencyFingerprint !== fingerprint) {
        throw Object.assign(new Error('Idempotency key was already used for different payment data'), { status: 409, code: 'IDEMPOTENCY_CONFLICT' });
      }
      if (params.afterCreated) await params.afterCreated(existingIdempotent.id, trx);
      return existingIdempotent;
    }

    if (params.learnerId) {
      const learner = await strapi.db.query(LEARNER_UID).findOne({
        where: { id: params.learnerId, tenant: { id: { $eq: params.tenantId } } },
        select: ['id'],
        transacting: trx,
      } as any);
      if (!learner?.id) throw Object.assign(new Error('Learner not found'), { status: 404, code: 'LEARNER_NOT_FOUND' });
    }

    const externalRef = text(params.externalRef);
    if (externalRefNormalized) {
      const duplicateRows = await strapi.db.query(PAYMENT_UID).findMany({
        where: {
          tenant: { id: { $eq: params.tenantId } },
          externalRefNormalized: { $eq: externalRefNormalized },
        },
        select: ['id', 'processingStatus', 'receivedBankCodeNormalized', 'receivedAccountNumberNormalized'],
        transacting: trx,
      } as any);
      const receivedBankNormalized = receivedProfile ? normalizeBankCode(receivedProfile.bankCode) : '';
      const receivedAccountNormalized = receivedProfile ? normalizeAccountNumber(receivedProfile.accountNumber) : '';
      const matchesReceivedAccount = (row: any) => {
        if (!row.receivedAccountNumberNormalized || !row.receivedBankCodeNormalized) return true;
        return row.receivedAccountNumberNormalized === receivedAccountNormalized
          && row.receivedBankCodeNormalized === receivedBankNormalized;
      };
      const activeDuplicate = (duplicateRows || []).find((row: any) => row.processingStatus !== 'cancelled' && matchesReceivedAccount(row));
      if (activeDuplicate?.id) throw Object.assign(new Error('A payment with this bank reference and receiving account already exists'), { status: 409, code: 'DUPLICATE_EXTERNAL_REF' });

      const cancelledDuplicate = (duplicateRows || []).find((row: any) => row.processingStatus === 'cancelled' && matchesReceivedAccount(row));
      if (cancelledDuplicate?.id) {
        const replacementId = Number(params.replacementForPaymentId);
        if (!Number.isInteger(replacementId) || replacementId !== Number(cancelledDuplicate.id)) {
          throw Object.assign(new Error('This bank reference belongs to a cancelled payment; replacement confirmation is required'), { status: 409, code: 'CANCELLED_PAYMENT_REPLACEMENT_REQUIRED', details: { cancelledPaymentId: cancelledDuplicate.id } });
        }
      }
    }

    const code = `PAY-${String(params.tenantId)}-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const payment = await strapi.db.query(PAYMENT_UID).create({
      data: {
        code,
        externalRef: externalRef || null,
        externalRefNormalized: externalRefNormalized || null,
        receivedPaymentProfile: receivedProfile?.id || null,
        receivedBankCodeSnapshot,
        receivedBankNameSnapshot,
        receivedAccountNumberSnapshot,
        receivedAccountHolderSnapshot,
        receivedBankCodeNormalized: receivedProfile ? normalizeBankCode(receivedProfile.bankCode) : null,
        receivedAccountNumberNormalized: receivedProfile ? normalizeAccountNumber(receivedProfile.accountNumber) : null,
        idempotencyKey,
        idempotencyFingerprint: fingerprint,
        tenantIdSnapshot: Number(params.tenantId),
        replacementForPayment: params.replacementForPaymentId ? Number(params.replacementForPaymentId) : null,
        learner: params.learnerId || null,
        amount,
        paymentDate: paymentDate.toISOString(),
        method,
        transferContent: text(params.transferContent) || null,
        note: text(params.note) || null,
        source: params.source || 'manual',
        processingStatus: params.learnerId ? 'identified' : 'received',
        tenant: params.tenantId,
        recordedBy: params.recordedBy,
        recordedAt: new Date().toISOString(),
      },
      populate: { learner: { select: ['id', 'code', 'fullName'] } },
      transacting: trx,
    } as any);

    if (params.learnerId && Array.isArray(params.allocations) && params.allocations.length) {
      await allocatePaymentRows(trx, params.tenantId, params.learnerId, payment.id, amount, params.allocations, params.recordedBy);
    }

    await refreshPaymentProcessingStatus(Number(payment.id), trx);
    if (params.afterCreated) await params.afterCreated(Number(payment.id), trx);
    const fresh = await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: payment.id },
      populate: { learner: { select: ['id', 'code', 'fullName'] } },
      transacting: trx,
    } as any);
    return fresh;
  });
}

async function allocatePaymentRows(trx: any, tenantId: number | string, learnerId: number, paymentId: number, paymentAmount: number, allocations: unknown[], recordedBy: string) {
  const payment = await strapi.db.query(PAYMENT_UID).findOne({
    where: { id: paymentId, tenant: { id: { $eq: tenantId } } },
    select: ['id', 'amount', 'processingStatus'],
    populate: { learner: { select: ['id'] } },
    transacting: trx,
  } as any);
  if (!payment?.id) throw Object.assign(new Error('Payment not found'), { status: 404, code: 'PAYMENT_NOT_FOUND' });
  if (payment.processingStatus === 'cancelled') throw Object.assign(new Error('Cancelled payments cannot be allocated'), { status: 409, code: 'PAYMENT_CANCELLED' });
  if (relationId(payment.learner) && Number(relationId(payment.learner)) !== learnerId) {
    throw Object.assign(new Error('Payment learner does not match fee item learner'), { status: 400, code: 'LEARNER_MISMATCH' });
  }

  await advisoryLock(trx, tenantId, `fee-payment:${paymentId}`);
  await advisoryLock(trx, tenantId, `fee-learner-debt:${learnerId}`);

  const existingAllocations = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: { payment: { id: { $eq: paymentId } }, status: { $ne: 'reversed' } },
    select: ['amount'],
    transacting: trx,
  } as any);
  let allocatedTotal = roundMoney((existingAllocations || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0));
  const paymentRemaining = roundMoney(Number(payment.amount || paymentAmount) - allocatedTotal);
  if (paymentRemaining < 0) throw Object.assign(new Error('Payment is over allocated'), { status: 400, code: 'PAYMENT_OVER_ALLOCATED' });

  let requestedTotal = 0;
  const normalized = [];
  for (const raw of allocations) {
    const row: any = raw;
    const feeItemId = Number(row?.feeItemId || row?.id);
    const allocationAmount = positiveMoney(row?.amount);
    if (!Number.isInteger(feeItemId) || feeItemId <= 0) throw Object.assign(new Error('feeItemId is invalid'), { status: 400, code: 'INVALID_FEE_ITEM' });
    if (!Number.isFinite(allocationAmount) || allocationAmount <= 0) throw Object.assign(new Error('allocation amount must be greater than 0'), { status: 400, code: 'INVALID_ALLOCATION_AMOUNT' });
    requestedTotal = roundMoney(requestedTotal + allocationAmount);
    normalized.push({ feeItemId, amount: allocationAmount });
  }
  if (requestedTotal > paymentRemaining + 0.000001) throw Object.assign(new Error('Allocations exceed the unallocated payment amount'), { status: 400, code: 'ALLOCATION_EXCEEDS_PAYMENT' });

  for (const item of normalized) {
    await advisoryLock(trx, tenantId, `fee-item:${item.feeItemId}`);
    const feeItem = await strapi.db.query(FEE_ITEM_UID).findOne({
      where: { id: item.feeItemId, tenant: { id: { $eq: tenantId } }, learner: { id: { $eq: learnerId } } },
      populate: { feeSheet: { select: ['id', 'feeSheetStatus', 'isPubliclyPublished'] } },
      transacting: trx,
    } as any);
    if (!feeItem?.id) throw Object.assign(new Error('Fee item does not belong to learner and tenant'), { status: 400, code: 'INVALID_FEE_ITEM' });
    const sheetStatus = text(feeItem.feeSheet?.feeSheetStatus).toLowerCase();
    if (sheetStatus === 'draft') throw Object.assign(new Error('Draft fee sheets cannot be allocated'), { status: 409, code: 'DRAFT_FEE_ITEM' });
    if (feeItem.feeSheet?.isPubliclyPublished !== true) throw Object.assign(new Error('Fee sheet is not publicly eligible for allocation'), { status: 409, code: 'FEE_ITEM_NOT_ELIGIBLE' });
    const paid = await getActivePaidAmount(item.feeItemId, trx);
    const remaining = roundMoney(Math.max(0, Number(feeItem.amount || 0) - paid));
    if (item.amount > remaining + 0.000001) throw Object.assign(new Error('Allocation exceeds fee item remaining amount'), { status: 400, code: 'ALLOCATION_EXCEEDS_FEE_ITEM' });

    await strapi.db.query(PAYMENT_ALLOCATION_UID).create({
      data: {
        payment: paymentId,
        feeItem: item.feeItemId,
        amount: item.amount,
        allocatedAt: new Date().toISOString(),
        allocatedBy: recordedBy,
        status: 'active',
        tenant: tenantId,
      },
      transacting: trx,
    } as any);
    await refreshFeeItemStatus(item.feeItemId, trx);
  }
  await refreshPaymentProcessingStatus(paymentId, trx);
  return requestedTotal;
}

export async function addPaymentAllocations(params: {
  tenantId: number | string;
  paymentId: number;
  learnerId: number;
  allocations: unknown[];
  recordedBy: string;
}) {
  return await strapi.db.connection.transaction(async (trx: any) => {
    const payment = await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: params.paymentId, tenant: { id: { $eq: params.tenantId } } },
      populate: { learner: { select: ['id'] } },
      transacting: trx,
    } as any);
    if (!payment?.id) throw Object.assign(new Error('Payment not found'), { status: 404, code: 'PAYMENT_NOT_FOUND' });
    if (payment.processingStatus === 'cancelled') throw Object.assign(new Error('Cancelled payments cannot be allocated'), { status: 409, code: 'PAYMENT_CANCELLED' });
    const paymentLearnerId = relationId(payment.learner);
    if (paymentLearnerId && paymentLearnerId !== params.learnerId) throw Object.assign(new Error('Payment learner mismatch'), { status: 400, code: 'LEARNER_MISMATCH' });
    if (!paymentLearnerId) {
      await strapi.db.query(PAYMENT_UID).update({
        where: { id: params.paymentId },
        data: { learner: params.learnerId, processingStatus: 'identified' },
        transacting: trx,
      } as any);
    }
    await allocatePaymentRows(trx, params.tenantId, params.learnerId, params.paymentId, Number(payment.amount || 0), params.allocations, params.recordedBy);
    return await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: params.paymentId },
      populate: { learner: { select: ['id', 'code', 'fullName'] }, allocations: true },
      transacting: trx,
    } as any);
  });
}

export async function reversePaymentAllocation(params: {
  tenantId: number | string;
  paymentId: number;
  allocationId: number;
  reason: unknown;
  recordedBy: string;
}) {
  const reason = text(params.reason);
  if (!reason) throw Object.assign(new Error('reason is required'), { status: 400, code: 'REVERSAL_REASON_REQUIRED' });
  return await strapi.db.connection.transaction(async (trx: any) => {
    await advisoryLock(trx, params.tenantId, `fee-payment:${params.paymentId}`);
    const allocation = await strapi.db.query(PAYMENT_ALLOCATION_UID).findOne({
      where: {
        id: params.allocationId,
        payment: { id: { $eq: params.paymentId } },
        tenant: { id: { $eq: params.tenantId } },
      },
      populate: { feeItem: { select: ['id'] } },
      transacting: trx,
    } as any);
    if (!allocation?.id) throw Object.assign(new Error('Allocation not found'), { status: 404, code: 'ALLOCATION_NOT_FOUND' });
    if (allocation.status === 'reversed') throw Object.assign(new Error('Allocation is already reversed'), { status: 409, code: 'ALLOCATION_ALREADY_REVERSED' });
    await strapi.db.query(PAYMENT_ALLOCATION_UID).update({
      where: { id: allocation.id },
      data: {
        status: 'reversed',
        reversedAt: new Date().toISOString(),
        reversedBy: params.recordedBy,
        reversalReason: reason,
      },
      transacting: trx,
    } as any);
    const feeItemId = relationId(allocation.feeItem);
    if (feeItemId) await refreshFeeItemStatus(feeItemId, trx);
    await refreshPaymentProcessingStatus(params.paymentId, trx);
    return await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: params.paymentId },
      populate: { learner: { select: ['id', 'code', 'fullName'] }, allocations: true },
      transacting: trx,
    } as any);
  });
}

export async function updatePaymentInformation(params: {
  tenantId: number | string;
  paymentId: number;
  payload: Record<string, unknown>;
  editedBy: string;
}) {
  const data = params.payload || {};
  assertEditablePaymentFields(data);
  const reason = text(data.reason);
  if (!reason) {
    throw Object.assign(new Error('Edit reason is required'), { status: 400, code: 'EDIT_REASON_REQUIRED' });
  }

  return await strapi.db.connection.transaction(async (trx: any) => {
    await advisoryLock(trx, params.tenantId, `fee-payment:${params.paymentId}`);
    const payment = await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: params.paymentId, tenant: { id: { $eq: params.tenantId } } },
      populate: {
        receivedPaymentProfile: { select: ['id', 'bankCode', 'bankName', 'accountNumber', 'accountHolder'] },
      },
      transacting: trx,
    } as any);
    if (!payment?.id) throw Object.assign(new Error('Payment not found'), { status: 404, code: 'PAYMENT_NOT_FOUND' });
    if (payment.processingStatus === 'cancelled') {
      throw Object.assign(new Error('Cancelled payments cannot be edited'), { status: 409, code: 'PAYMENT_CANCELLED' });
    }

    const source = text(payment.source) || 'manual';
    const requestedMethod = Object.prototype.hasOwnProperty.call(data, 'method') ? text(data.method).toLowerCase() : text(payment.method);
    if (!['cash', 'transfer', 'other'].includes(requestedMethod)) {
      throw Object.assign(new Error('Payment method is invalid'), { status: 400, code: 'INVALID_METHOD' });
    }
    if (source === 'bank_statement') {
      const protectedFields = ['paymentDate', 'method', 'receivedPaymentProfileId', 'externalRef', 'transferContent'];
      const changedProtected = protectedFields.some((field) => Object.prototype.hasOwnProperty.call(data, field));
      if (changedProtected) {
        throw Object.assign(new Error('Bank statement payment data is protected; only note can be edited here'), {
          status: 409,
          code: 'BANK_STATEMENT_PAYMENT_PROTECTED',
        });
      }
    }

    let receivedProfile = payment.receivedPaymentProfile || null;
    if (requestedMethod === 'transfer') {
      const requestedProfileId = Object.prototype.hasOwnProperty.call(data, 'receivedPaymentProfileId')
        ? data.receivedPaymentProfileId
        : relationId(payment.receivedPaymentProfile);
      receivedProfile = await resolveReceivedAccount(params.tenantId, requestedProfileId);
      if (!receivedProfile?.id) {
        throw Object.assign(new Error('A valid receiving payment profile is required for bank transfer'), {
          status: 400,
          code: 'RECEIVED_ACCOUNT_REQUIRED',
        });
      }
    } else {
      receivedProfile = null;
    }

    const nextExternalRef = requestedMethod === 'transfer'
      ? (Object.prototype.hasOwnProperty.call(data, 'externalRef') ? text(data.externalRef) : text(payment.externalRef))
      : null;
    const nextExternalRefNormalized = normalizeExternalRef(nextExternalRef);
    const nextBankNormalized = receivedProfile ? normalizeBankCode(receivedProfile.bankCode) : '';
    const nextAccountNormalized = receivedProfile ? normalizeAccountNumber(receivedProfile.accountNumber) : '';

    if (nextExternalRefNormalized) {
      await advisoryLock(trx, params.tenantId, `fee-bank-reference:${nextBankNormalized}:${nextAccountNormalized}:${nextExternalRefNormalized}`);
      const duplicates = await strapi.db.query(PAYMENT_UID).findMany({
        where: {
          tenant: { id: { $eq: params.tenantId } },
          id: { $ne: params.paymentId },
          externalRefNormalized: { $eq: nextExternalRefNormalized },
          processingStatus: { $ne: 'cancelled' },
        },
        select: ['id', 'receivedBankCodeNormalized', 'receivedAccountNumberNormalized'],
        transacting: trx,
      } as any);
      const duplicate = (duplicates || []).find((row: any) => {
        const rowBank = text(row.receivedBankCodeNormalized);
        const rowAccount = text(row.receivedAccountNumberNormalized);
        if (!rowBank || !rowAccount) return true;
        return rowBank === nextBankNormalized && rowAccount === nextAccountNormalized;
      });
      if (duplicate?.id) {
        throw Object.assign(new Error('A different active payment already uses this receiving account and bank reference'), {
          status: 409,
          code: 'DUPLICATE_EXTERNAL_REF',
        });
      }
    }

    const before = {
      paymentDate: payment.paymentDate || null,
      method: text(payment.method),
      receivedAccount: serializeBankSnapshot(payment),
      externalRef: text(payment.externalRef) || null,
      transferContent: text(payment.transferContent) || null,
      note: text(payment.note) || null,
    };
    const after = {
      paymentDate: Object.prototype.hasOwnProperty.call(data, 'paymentDate') ? normalizeEditableDate(data.paymentDate) : payment.paymentDate,
      method: requestedMethod,
      receivedAccount: receivedProfile ? {
        profileId: relationId(receivedProfile),
        bankCode: text(receivedProfile.bankCode).toUpperCase(),
        bankName: text(receivedProfile.bankName),
        accountNumber: text(receivedProfile.accountNumber),
        accountHolder: text(receivedProfile.accountHolder),
      } : {
        profileId: null,
        bankCode: '',
        bankName: '',
        accountNumber: '',
        accountHolder: '',
      },
      externalRef: nextExternalRef || null,
      transferContent: requestedMethod === 'transfer'
        ? (Object.prototype.hasOwnProperty.call(data, 'transferContent') ? text(data.transferContent) || null : text(payment.transferContent) || null)
        : null,
      note: Object.prototype.hasOwnProperty.call(data, 'note') ? text(data.note) || null : text(payment.note) || null,
    };

    const changedFields: Array<{ field: string; before: unknown; after: unknown }> = [];
    for (const field of ['paymentDate', 'method', 'receivedAccount', 'externalRef', 'transferContent', 'note'] as const) {
      if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
        changedFields.push({ field, before: before[field], after: after[field] });
      }
    }
    if (!changedFields.length) {
      throw Object.assign(new Error('No payment information changed'), { status: 400, code: 'NO_PAYMENT_CHANGES' });
    }

    const history = Array.isArray(payment.editHistory) ? payment.editHistory : [];
    const aliases = Array.isArray(payment.externalRefAliases) ? [...payment.externalRefAliases] : [];
    const previousRef = normalizeExternalRef(payment.externalRef);
    if (previousRef && !aliases.includes(previousRef)) aliases.push(previousRef);
    const auditEntry = {
      at: new Date().toISOString(),
      by: params.editedBy,
      reason,
      changedFields,
    };

    await strapi.db.query(PAYMENT_UID).update({
      where: { id: payment.id },
      data: {
        paymentDate: after.paymentDate,
        method: after.method,
        receivedPaymentProfile: receivedProfile?.id || null,
        receivedBankCodeSnapshot: receivedProfile ? text(receivedProfile.bankCode).toUpperCase() || null : null,
        receivedBankNameSnapshot: receivedProfile ? text(receivedProfile.bankName) || null : null,
        receivedAccountNumberSnapshot: receivedProfile ? text(receivedProfile.accountNumber) || null : null,
        receivedAccountHolderSnapshot: receivedProfile ? text(receivedProfile.accountHolder) || null : null,
        receivedBankCodeNormalized: nextBankNormalized || null,
        receivedAccountNumberNormalized: nextAccountNormalized || null,
        externalRef: after.externalRef,
        externalRefNormalized: nextExternalRefNormalized || null,
        externalRefAliases: aliases,
        transferContent: after.transferContent,
        note: after.note,
        editHistory: [...history, auditEntry],
      },
      transacting: trx,
    } as any);

    return await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: payment.id },
      populate: { receivedPaymentProfile: { select: ['id', 'name'] } },
      transacting: trx,
    } as any);
  });
}

export async function cancelPayment(params: {
  tenantId: number | string;
  paymentId: number;
  reason: unknown;
  recordedBy: string;
}) {
  const reason = text(params.reason);
  if (!reason) throw Object.assign(new Error('reason is required'), { status: 400, code: 'CANCEL_REASON_REQUIRED' });
  return await strapi.db.connection.transaction(async (trx: any) => {
    await advisoryLock(trx, params.tenantId, `fee-payment:${params.paymentId}`);
    const payment = await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: params.paymentId, tenant: { id: { $eq: params.tenantId } } },
      select: ['id', 'processingStatus'],
      transacting: trx,
    } as any);
    if (!payment?.id) throw Object.assign(new Error('Payment not found'), { status: 404, code: 'PAYMENT_NOT_FOUND' });
    if (payment.processingStatus === 'cancelled') throw Object.assign(new Error('Payment is already cancelled'), { status: 409, code: 'PAYMENT_ALREADY_CANCELLED' });
    const allocations = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
      where: { payment: { id: { $eq: params.paymentId } }, status: { $ne: 'reversed' } },
      populate: { feeItem: { select: ['id'] } },
      transacting: trx,
    } as any);
    for (const allocation of allocations || []) {
      await strapi.db.query(PAYMENT_ALLOCATION_UID).update({
        where: { id: allocation.id },
        data: {
          status: 'reversed',
          reversedAt: new Date().toISOString(),
          reversedBy: params.recordedBy,
          reversalReason: `Payment cancelled: ${reason}`,
        },
        transacting: trx,
      } as any);
      const feeItemId = relationId(allocation.feeItem);
      if (feeItemId) await refreshFeeItemStatus(feeItemId, trx);
    }
    await strapi.db.query(PAYMENT_UID).update({
      where: { id: params.paymentId },
      data: {
        processingStatus: 'cancelled',
        cancelledAt: new Date().toISOString(),
        cancelledBy: params.recordedBy,
        cancellationReason: reason,
      },
      transacting: trx,
    } as any);
    return await strapi.db.query(PAYMENT_UID).findOne({
      where: { id: params.paymentId },
      populate: { learner: { select: ['id', 'code', 'fullName'] }, allocations: true },
      transacting: trx,
    } as any);
  });
}
