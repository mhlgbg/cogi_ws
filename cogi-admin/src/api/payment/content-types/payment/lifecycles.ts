import { errors } from '@strapi/utils';

const PAYMENT_UID = 'api::payment.payment';
const LEARNER_UID = 'api::learner.learner';
const PAYMENT_ALLOCATION_UID = 'api::payment-allocation.payment-allocation';
const {
  normalizeExternalRef,
  normalizeBankCode,
  normalizeAccountNumber,
} = require('../../services/payment-integrity');

function toText(value: unknown) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function extractRelationRef(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value !== 'object') return null;

  const relationValue = value as {
    id?: number | string;
    documentId?: string;
    connect?: Array<{ id?: number | string; documentId?: string } | number | string> | { id?: number | string; documentId?: string };
  };

  if (relationValue.id !== undefined) return relationValue.id;
  if (relationValue.documentId) return relationValue.documentId;

  const { connect } = relationValue;
  if (Array.isArray(connect) && connect.length > 0) {
    const first = connect[0] as { id?: number | string; documentId?: string } | number | string;
    if (typeof first === 'string' || typeof first === 'number') return first;
    if (first?.id !== undefined) return first.id;
    if (first?.documentId) return first.documentId;
  }

  if (connect && typeof connect === 'object') {
    const asObject = connect as { id?: number | string; documentId?: string };
    if (asObject.id !== undefined) return asObject.id;
    if (asObject.documentId) return asObject.documentId;
  }

  return null;
}

function extractEntryRelationRef(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value !== 'object') return null;

  const relation = value as { id?: number | string; documentId?: string };
  if (relation.id !== undefined) return relation.id;
  if (relation.documentId) return relation.documentId;

  return null;
}

function toDecimal(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toDateTime(value: unknown) {
  const text = toText(value);
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new errors.ApplicationError('Invalid paymentDate value');
  }
  return date.toISOString();
}

async function getExistingPayment(where: unknown) {
  const id = (where as { id?: number | string } | undefined)?.id;
  if (!id) return null;

  return strapi.db.query(PAYMENT_UID).findOne({
    where: { id },
    populate: {
      learner: { populate: { tenant: { select: ['id'] } } },
      tenant: { select: ['id'] },
      receivedPaymentProfile: { select: ['id', 'bankCode', 'bankName', 'accountNumber', 'accountHolder'] },
    },
  });
}

async function getPaymentAllocationSum(paymentId: string | number, excludeId?: string | number | null) {
  const rows = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: excludeId
      ? {
          payment: { id: { $eq: paymentId } },
          status: { $ne: 'reversed' },
          id: { $ne: excludeId },
        }
      : {
          payment: { id: { $eq: paymentId } },
          status: { $ne: 'reversed' },
        },
    select: ['amount'],
  });

  return (rows || []).reduce((sum: number, item: any) => sum + toDecimal(item?.amount, 0), 0);
}

async function ensurePaymentValid(params: { data?: Record<string, unknown>; where?: unknown }) {
  const data = params.data || {};
  const existing = await getExistingPayment(params.where);

  const learnerRef = extractRelationRef(data.learner) || extractEntryRelationRef(existing?.learner);
  const tenantRef = extractRelationRef(data.tenant) || extractEntryRelationRef(existing?.tenant) || extractEntryRelationRef(existing?.learner?.tenant);
  const amount = toDecimal(data.amount ?? existing?.amount, NaN);
  const paymentDate = toDateTime(data.paymentDate ?? existing?.paymentDate);
  const externalRefNormalized = normalizeExternalRef(data.externalRef ?? existing?.externalRef);

  if (!tenantRef) throw new errors.ApplicationError('tenant is required');
  if (!Number.isFinite(amount) || amount <= 0) throw new errors.ApplicationError('amount must be greater than 0');
  if (!paymentDate) throw new errors.ApplicationError('paymentDate is required');

  if (learnerRef) {
    const learner = await strapi.db.query(LEARNER_UID).findOne({
      where: { id: learnerRef },
      populate: { tenant: { select: ['id'] } },
    });
    if (!learner?.id) throw new errors.ApplicationError('learner is invalid');
    const learnerTenantRef = extractEntryRelationRef(learner?.tenant);
    if (String(learnerTenantRef || '') !== String(tenantRef)) {
      throw new errors.ApplicationError('learner does not belong to the selected tenant');
    }
  }

  const existingId = (existing as { id?: number | string } | null)?.id;
  if (existingId) {
    const allocationSum = await getPaymentAllocationSum(existingId);
    if (allocationSum > amount + 0.000001) {
      throw new errors.ApplicationError('payment amount cannot be less than its allocated total');
    }
  }

  data.amount = amount;
  data.paymentDate = paymentDate;
  data.externalRefNormalized = externalRefNormalized || null;
  data.tenantIdSnapshot = Number(tenantRef) || null;
  const hasReceivedProfileUpdate = Object.prototype.hasOwnProperty.call(data, 'receivedPaymentProfile');
  const profileRef = hasReceivedProfileUpdate ? extractRelationRef(data.receivedPaymentProfile) : null;
  if (hasReceivedProfileUpdate && profileRef) {
    const profile = await strapi.db.query('api::payment-profile.payment-profile').findOne({
      where: { id: profileRef, tenant: { id: { $eq: tenantRef } }, isActive: true },
    });
    if (!profile?.id) throw new errors.ApplicationError('receivedPaymentProfile is invalid');
    data.receivedPaymentProfile = profile.id;
    data.receivedBankCodeSnapshot = toText(profile.bankCode).toUpperCase() || null;
    data.receivedBankNameSnapshot = toText(profile.bankName) || null;
    data.receivedAccountNumberSnapshot = toText(profile.accountNumber) || null;
    data.receivedAccountHolderSnapshot = toText(profile.accountHolder) || null;
    data.receivedBankCodeNormalized = normalizeBankCode(profile.bankCode) || null;
    data.receivedAccountNumberNormalized = normalizeAccountNumber(profile.accountNumber) || null;
  } else if (hasReceivedProfileUpdate) {
    data.receivedBankCodeSnapshot = null;
    data.receivedBankNameSnapshot = null;
    data.receivedAccountNumberSnapshot = null;
    data.receivedAccountHolderSnapshot = null;
    data.receivedBankCodeNormalized = null;
    data.receivedAccountNumberNormalized = null;
  }
  if (Object.prototype.hasOwnProperty.call(data, 'note')) data.note = toText(data.note) || null;
  if (Object.prototype.hasOwnProperty.call(data, 'method')) {
    const method = toText(data.method).toLowerCase();
    data.method = ['transfer', 'other'].includes(method) ? method : 'cash';
  }
}

export default {
  async beforeCreate(event: any) {
    await ensurePaymentValid({ data: event.params?.data });
  },

  async beforeUpdate(event: any) {
    await ensurePaymentValid({ data: event.params?.data, where: event.params?.where });
  },
};