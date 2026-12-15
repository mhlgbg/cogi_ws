import { errors } from '@strapi/utils';

const FEE_ITEM_UID = 'api::fee-item.fee-item';
const FEE_SHEET_UID = 'api::fee-sheet.fee-sheet';
const LEARNER_UID = 'api::learner.learner';

function toText(value: unknown) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function extractRelationRef(value: unknown): string | number | null {
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (!value || typeof value !== 'object') return null;
  const relation = value as { id?: number | string; documentId?: string; connect?: any; set?: any };
  if (relation.id !== undefined) return relation.id;
  if (relation.documentId) return relation.documentId;
  for (const candidate of [relation.connect, relation.set]) {
    if (Array.isArray(candidate) && candidate.length > 0) {
      const first = candidate[0];
      if (typeof first === 'string' || typeof first === 'number') return first;
      if (first?.id !== undefined) return first.id;
    }
  }
  return null;
}

function toDecimal(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toInteger(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : fallback;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function getExistingFeeItem(where: unknown) {
  const id = (where as { id?: number | string } | undefined)?.id;
  if (!id) return null;
  return strapi.db.query(FEE_ITEM_UID).findOne({
    where: { id },
    populate: {
      feeSheet: { populate: { tenant: { select: ['id'] } } },
      learner: { populate: { tenant: { select: ['id'] } } },
      tenant: { select: ['id'] },
    },
  });
}

async function ensureFeeItemValid(params: { data?: Record<string, unknown>; where?: unknown }) {
  const data = params.data || {};
  const existing = await getExistingFeeItem(params.where);
  const feeSheetRef = extractRelationRef(data.feeSheet) || extractRelationRef(existing?.feeSheet);
  const learnerRef = extractRelationRef(data.learner) || extractRelationRef(existing?.learner);
  const tenantRef = extractRelationRef(data.tenant) || extractRelationRef(existing?.tenant) || extractRelationRef(existing?.feeSheet?.tenant);

  if (!feeSheetRef) throw new errors.ApplicationError('feeSheet is required');
  if (!learnerRef) throw new errors.ApplicationError('learner is required');
  if (!tenantRef) throw new errors.ApplicationError('tenant is required');

  const [feeSheet, learner] = await Promise.all([
    strapi.db.query(FEE_SHEET_UID).findOne({ where: { id: feeSheetRef }, populate: { tenant: { select: ['id'] } } }),
    strapi.db.query(LEARNER_UID).findOne({ where: { id: learnerRef }, populate: { tenant: { select: ['id'] } } }),
  ]);

  if (!feeSheet?.id) throw new errors.ApplicationError('feeSheet is invalid');
  if (!learner?.id) throw new errors.ApplicationError('learner is invalid');
  if (String(extractRelationRef(feeSheet.tenant) || '') !== String(tenantRef)) {
    throw new errors.ApplicationError('feeSheet does not belong to the selected tenant');
  }
  if (String(extractRelationRef(learner.tenant) || '') !== String(tenantRef)) {
    throw new errors.ApplicationError('learner does not belong to the selected tenant');
  }

  const duplicateRows = await strapi.db.query(FEE_ITEM_UID).findMany({
    where: {
      feeSheet: { id: { $eq: feeSheet.id } },
      learner: { id: { $eq: learner.id } },
    },
    select: ['id'],
  });
  const existingId = existing?.id ? String(existing.id) : '';
  if ((duplicateRows || []).some((row: any) => String(row.id) !== existingId)) {
    throw new errors.ApplicationError('FeeItem already exists for this learner and feeSheet');
  }

  const quantity = Math.max(0, toInteger(data.quantity ?? existing?.quantity, 0));
  const unitPrice = Math.max(0, toDecimal(data.unitPrice ?? existing?.unitPrice, 0));
  const discountPercent = Math.max(0, Math.min(100, toDecimal(data.discountPercent ?? existing?.discountPercent, 0)));
  const discountAmount = Math.max(0, toDecimal(data.discountAmount ?? existing?.discountAmount, 0));
  const grossAmount = roundMoney(quantity * unitPrice);
  const percentDiscount = roundMoney(grossAmount * discountPercent / 100);
  const amount = roundMoney(Math.max(0, grossAmount - percentDiscount - discountAmount));

  data.quantity = quantity;
  data.unitPrice = unitPrice;
  data.discountPercent = discountPercent;
  data.discountAmount = discountAmount;
  data.grossAmount = grossAmount;
  data.amount = amount;
  if (Object.prototype.hasOwnProperty.call(data, 'itemName')) {
    data.itemName = toText(data.itemName) || null;
  } else if (!existing?.itemName) {
    data.itemName = null;
  }
  data.learnerCodeSnapshot = toText(learner.code) || null;
  data.learnerNameSnapshot = toText(learner.fullName) || null;
  if (Object.prototype.hasOwnProperty.call(data, 'note')) data.note = toText(data.note) || null;
}

export default {
  async beforeCreate(event: any) {
    await ensureFeeItemValid({ data: event.params?.data });
  },
  async beforeUpdate(event: any) {
    await ensureFeeItemValid({ data: event.params?.data, where: event.params?.where });
  },
};
