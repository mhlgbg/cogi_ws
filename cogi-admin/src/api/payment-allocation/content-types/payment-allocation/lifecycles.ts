import { errors } from '@strapi/utils';

const PAYMENT_ALLOCATION_UID = 'api::payment-allocation.payment-allocation';
const PAYMENT_UID = 'api::payment.payment';
const FEE_ITEM_UID = 'api::fee-item.fee-item';

function extractRelationRef(value: unknown): string | number | null {
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (!value || typeof value !== 'object') return null;
  const relation = value as { id?: number | string; connect?: any };
  if (relation.id !== undefined) return relation.id;
  if (Array.isArray(relation.connect) && relation.connect.length > 0) {
    const first = relation.connect[0];
    if (typeof first === 'string' || typeof first === 'number') return first;
    if (first?.id !== undefined) return first.id;
  }
  return null;
}

function toDecimal(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function getExistingAllocation(where: unknown) {
  const id = (where as { id?: number | string } | undefined)?.id;
  if (!id) return null;
  return strapi.db.query(PAYMENT_ALLOCATION_UID).findOne({
    where: { id },
    populate: {
      payment: { populate: { tenant: { select: ['id'] }, learner: { select: ['id'] } } },
      feeItem: { populate: { tenant: { select: ['id'] }, learner: { select: ['id'] } } },
      tenant: { select: ['id'] },
    },
  });
}

async function getActiveAllocationSum(paymentId: string | number, excludeId?: string | number | null) {
  const rows = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: {
      payment: { id: { $eq: paymentId } },
      status: { $ne: 'reversed' },
      ...(excludeId ? { id: { $ne: excludeId } } : {}),
    },
    select: ['amount'],
  });
  return (rows || []).reduce((sum: number, row: any) => sum + toDecimal(row.amount, 0), 0);
}

async function refreshFeeItemStatus(feeItemId: string | number) {
  const feeItem = await strapi.db.query(FEE_ITEM_UID).findOne({
    where: { id: feeItemId },
    select: ['id', 'amount'],
  });
  if (!feeItem?.id) return;
  const allocations = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: {
      feeItem: { id: { $eq: feeItem.id } },
      status: { $ne: 'reversed' },
    },
    select: ['amount'],
  });
  const paidAmount = roundMoney((allocations || []).reduce((sum: number, row: any) => sum + toDecimal(row.amount, 0), 0));
  const amount = roundMoney(toDecimal(feeItem.amount, 0));
  const status = paidAmount <= 0 ? 'unpaid' : (paidAmount < amount ? 'partial' : 'paid');
  await strapi.db.query(FEE_ITEM_UID).update({
    where: { id: feeItem.id },
    data: { feeItemPaymentStatus: status },
  });
}

async function validateAllocation(params: { data?: Record<string, unknown>; where?: unknown; state?: Record<string, unknown> }) {
  const data = params.data || {};
  const existing = await getExistingAllocation(params.where);
  const paymentRef = extractRelationRef(data.payment) || extractRelationRef(existing?.payment);
  const feeItemRef = extractRelationRef(data.feeItem) || extractRelationRef(existing?.feeItem);
  const tenantRef = extractRelationRef(data.tenant) || extractRelationRef(existing?.tenant) || extractRelationRef(existing?.payment?.tenant);
  const amount = roundMoney(toDecimal(data.amount ?? existing?.amount, NaN));

  if (!paymentRef) throw new errors.ApplicationError('payment is required');
  if (!feeItemRef) throw new errors.ApplicationError('feeItem is required');
  if (!tenantRef) throw new errors.ApplicationError('tenant is required');
  if (!Number.isFinite(amount) || amount <= 0) throw new errors.ApplicationError('amount must be greater than 0');

  const [payment, feeItem] = await Promise.all([
    strapi.db.query(PAYMENT_UID).findOne({ where: { id: paymentRef }, populate: { tenant: { select: ['id'] }, learner: { select: ['id'] } } }),
    strapi.db.query(FEE_ITEM_UID).findOne({ where: { id: feeItemRef }, populate: { tenant: { select: ['id'] }, learner: { select: ['id'] } }, select: ['id', 'amount'] }),
  ]);
  if (!payment?.id) throw new errors.ApplicationError('payment is invalid');
  if (!feeItem?.id) throw new errors.ApplicationError('feeItem is invalid');
  if (String(extractRelationRef(payment.tenant) || '') !== String(tenantRef)) throw new errors.ApplicationError('payment does not belong to the selected tenant');
  if (String(extractRelationRef(feeItem.tenant) || '') !== String(tenantRef)) throw new errors.ApplicationError('feeItem does not belong to the selected tenant');
  if (payment.learner?.id && String(payment.learner.id) !== String(feeItem.learner?.id || '')) {
    throw new errors.ApplicationError('payment learner does not match feeItem learner');
  }

  const existingId = existing?.id ? String(existing.id) : null;
  const paymentAllocated = await getActiveAllocationSum(payment.id, existingId);
  if (roundMoney(paymentAllocated + amount) > roundMoney(toDecimal(payment.amount, 0)) + 0.000001) {
    throw new errors.ApplicationError('total allocations cannot exceed payment amount');
  }

  const feeItemAllocatedRows = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: {
      feeItem: { id: { $eq: feeItem.id } },
      status: { $ne: 'reversed' },
      ...(existingId ? { id: { $ne: existingId } } : {}),
    },
    select: ['amount'],
  });
  const feeItemAllocated = (feeItemAllocatedRows || []).reduce((sum: number, row: any) => sum + toDecimal(row.amount, 0), 0);
  if (roundMoney(feeItemAllocated + amount) > roundMoney(toDecimal(feeItem.amount, 0)) + 0.000001) {
    throw new errors.ApplicationError('allocation amount exceeds feeItem remaining amount');
  }

  if (params.state) {
    params.state.previousFeeItemId = existing?.feeItem?.id || null;
  }
  data.amount = amount;
  data.status = data.status || 'active';
  data.allocatedAt = data.allocatedAt || existing?.allocatedAt || new Date().toISOString();
}

export default {
  async beforeCreate(event: any) {
    await validateAllocation({ data: event.params?.data, state: event.state });
  },
  async afterCreate(event: any) {
    const feeItemId = event.result?.feeItem?.id || event.result?.feeItem;
    if (feeItemId) await refreshFeeItemStatus(feeItemId);
  },
  async beforeUpdate(event: any) {
    await validateAllocation({ data: event.params?.data, where: event.params?.where, state: event.state });
  },
  async afterUpdate(event: any) {
    const nextFeeItemId = event.result?.feeItem?.id || event.result?.feeItem;
    const previousFeeItemId = event.state?.previousFeeItemId;
    if (previousFeeItemId) await refreshFeeItemStatus(previousFeeItemId);
    if (nextFeeItemId) await refreshFeeItemStatus(nextFeeItemId);
  },
  async beforeDelete(event: any) {
    const existing = await getExistingAllocation(event.params?.where);
    event.state.previousFeeItemId = existing?.feeItem?.id || null;
  },
  async afterDelete(event: any) {
    if (event.state?.previousFeeItemId) await refreshFeeItemStatus(event.state.previousFeeItemId);
  },
};
