import { mergeTenantWhere, resolveCurrentTenantId, toPositiveInt, toText, whereByParam } from '../../../utils/tenant-scope';

const FEE_ITEM_UID = 'api::fee-item.fee-item';
const FEE_SHEET_UID = 'api::fee-sheet.fee-sheet';
const LEARNER_UID = 'api::learner.learner';
const PAYMENT_ALLOCATION_UID = 'api::payment-allocation.payment-allocation';

async function requireAuthenticatedUser(ctx: any) {
  let authUser = ctx.state?.user;
  if (!authUser?.id) {
    try {
      const authHeader = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
      const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
      if (token) {
        const jwtService = strapi.plugin('users-permissions')?.service('jwt');
        const decoded = jwtService ? await jwtService.verify(token) : null;
        const userId = Number(decoded?.id);
        if (Number.isInteger(userId) && userId > 0) {
          authUser = await strapi.db.query('plugin::users-permissions.user').findOne({
            where: { id: userId },
            select: ['id', 'username', 'email', 'blocked'],
          });
          if (authUser?.id) ctx.state.user = authUser;
        }
      }
    } catch {}
  }
  if (!authUser?.id) {
    ctx.unauthorized('Unauthorized');
    return null;
  }
  if (authUser?.blocked) {
    ctx.unauthorized('Account is blocked');
    return null;
  }
  return authUser;
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getEffectiveItemName(row: any) {
  const customName = String(row?.itemName || '').trim();
  if (customName) return customName;
  return String(row?.feeSheet?.itemName || '').trim();
}

function parseNumeric(value: unknown, fallback = 0) {
  let text = String(value ?? '').trim().replace(/\s/g, '');
  if (!text) return fallback;
  if (text.includes('.') && text.includes(',')) {
    text = text.replace(/\./g, '').replace(/,/g, '.');
  } else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '');
  } else if (/^-?\d{1,3}(?:,\d{3})+$/.test(text)) {
    text = text.replace(/,/g, '');
  } else {
    text = text.replace(/,/g, '.');
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function validateFeeItemInput(body: any) {
  const quantity = parseNumeric(body.quantity, 0);
  const unitPrice = parseNumeric(body.unitPrice, 0);
  const discountPercent = parseNumeric(body.discountPercent, 0);
  const discountAmount = parseNumeric(body.discountAmount, 0);
  const itemName = String(body.itemName ?? '').trim();

  if (!Number.isInteger(quantity) || quantity < 0) throw new Error('Số lượng phải là số nguyên không âm');
  if (unitPrice < 0) throw new Error('Đơn giá không được âm');
  if (discountPercent < 0 || discountPercent > 100) throw new Error('Giảm giá phần trăm phải từ 0 đến 100');
  if (discountAmount < 0) throw new Error('Giảm giá bằng tiền không được âm');

  return {
    quantity,
    unitPrice: roundMoney(unitPrice),
    discountPercent: roundMoney(discountPercent),
    discountAmount: roundMoney(discountAmount),
    itemName: itemName || null,
  };
}

async function getPaidAmount(feeItemId: number) {
  const allocations = await strapi.db.query(PAYMENT_ALLOCATION_UID).findMany({
    where: {
      feeItem: { id: { $eq: feeItemId } },
      status: { $ne: 'reversed' },
    },
    select: ['amount'],
  });
  return roundMoney((allocations || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0));
}

function normalizeFeeItem(row: any, paidAmount = 0) {
  const amount = Number(row.amount || 0);
  return {
    id: row.id,
    itemName: String(row.itemName || '').trim() || null,
    effectiveItemName: getEffectiveItemName(row),
    learner: row.learner ? { id: row.learner.id, code: row.learner.code || '', name: row.learner.fullName || '' } : null,
    learnerCodeSnapshot: row.learnerCodeSnapshot || row.learner?.code || '',
    learnerNameSnapshot: row.learnerNameSnapshot || row.learner?.fullName || '',
    quantity: Number(row.quantity || 0),
    unitPrice: Number(row.unitPrice || 0),
    discountPercent: Number(row.discountPercent || 0),
    discountAmount: Number(row.discountAmount || 0),
    grossAmount: Number(row.grossAmount || 0),
    amount,
    paidAmount,
    remaining: roundMoney(Math.max(0, amount - paidAmount)),
    feeItemPaymentStatus: row.feeItemPaymentStatus || 'unpaid',
    status: row.feeItemPaymentStatus || 'unpaid',
    note: row.note || '',
  };
}

export default {
  async listing(ctx: any) {
    if (!(await requireAuthenticatedUser(ctx))) return;
    const tenantId = resolveCurrentTenantId(ctx);
    const feeSheetId = Number(ctx.query?.feeSheetId);
    if (!Number.isInteger(feeSheetId) || feeSheetId <= 0) return ctx.badRequest('feeSheetId is required');

    const feeSheet = await strapi.db.query(FEE_SHEET_UID).findOne({
      where: mergeTenantWhere({ id: feeSheetId }, tenantId),
      select: ['id'],
    });
    if (!feeSheet) return ctx.notFound('Fee sheet not found');

    const page = toPositiveInt(ctx.query?.page, 1);
    const pageSize = Math.min(100, toPositiveInt(ctx.query?.pageSize, 20));
    const keyword = toText(ctx.query?.keyword).toLowerCase();
    const status = toText(ctx.query?.feeItemPaymentStatus || ctx.query?.status).toLowerCase();
    const where: Record<string, unknown> = mergeTenantWhere({
      feeSheet: { id: { $eq: feeSheetId } },
    }, tenantId);
    if (status) where.$and = [...(where.$and as any[] || []), { feeItemPaymentStatus: status }];

    const [rows, total] = await Promise.all([
      strapi.db.query(FEE_ITEM_UID).findMany({
        where,
        populate: {
          learner: { select: ['id', 'code', 'fullName'] },
          feeSheet: { select: ['id', 'itemName'] },
        },
        offset: (page - 1) * pageSize,
        limit: pageSize,
        orderBy: [{ learnerCodeSnapshot: 'asc' }, { id: 'asc' }],
      }),
      strapi.db.query(FEE_ITEM_UID).count({ where }),
    ]);

    const filtered = keyword
      ? (rows || []).filter((row: any) => `${row.learnerCodeSnapshot || ''} ${row.learnerNameSnapshot || ''} ${row.learner?.code || ''} ${row.learner?.fullName || ''}`.toLowerCase().includes(keyword))
      : (rows || []);
    const normalized = [];
    let totalAmount = 0;
    let totalPaid = 0;
    for (const row of filtered) {
      const paidAmount = await getPaidAmount(row.id);
      const item = normalizeFeeItem(row, paidAmount);
      normalized.push(item);
      totalAmount += item.amount;
      totalPaid += item.paidAmount;
    }

    ctx.body = {
      data: normalized,
      pagination: { page, pageSize, total: keyword ? normalized.length : total },
      summary: {
        totalAmount: roundMoney(totalAmount),
        totalPaid: roundMoney(totalPaid),
        totalRemaining: roundMoney(Math.max(0, totalAmount - totalPaid)),
      },
    };
  },

  async createForFeeSheet(ctx: any) {
    if (!(await requireAuthenticatedUser(ctx))) return;
    const tenantId = resolveCurrentTenantId(ctx);
    const feeSheetId = Number(ctx.params?.id);
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    const learnerId = Number(body.learnerId || body.learner);
    if (!Number.isInteger(learnerId) || learnerId <= 0) return ctx.badRequest('learnerId is required');
    const feeSheet = await strapi.db.query(FEE_SHEET_UID).findOne({ where: mergeTenantWhere({ id: feeSheetId }, tenantId) });
    if (!feeSheet) return ctx.notFound('Fee sheet not found');
    const learner = await strapi.db.query(LEARNER_UID).findOne({ where: mergeTenantWhere({ id: learnerId }, tenantId) });
    if (!learner) return ctx.notFound('Learner not found');
    try {
      const values = validateFeeItemInput(body);
      const row = await strapi.db.query(FEE_ITEM_UID).create({
        data: {
          feeSheet: feeSheet.id,
          learner: learner.id,
          quantity: values.quantity,
          unitPrice: values.unitPrice,
          discountPercent: values.discountPercent,
          discountAmount: values.discountAmount,
          itemName: values.itemName,
          note: toText(body.note) || null,
          tenant: tenantId,
        },
        populate: {
          learner: { select: ['id', 'code', 'fullName'] },
          feeSheet: { select: ['id', 'itemName'] },
        },
      });
      ctx.body = { data: normalizeFeeItem(row, await getPaidAmount(row.id)) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Failed to create fee item');
    }
  },

  async updateForFeeSheet(ctx: any) {
    if (!(await requireAuthenticatedUser(ctx))) return;
    const tenantId = resolveCurrentTenantId(ctx);
    const feeSheetId = Number(ctx.params?.id);
    const feeItemId = Number(ctx.params?.feeItemId);
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    const row = await strapi.db.query(FEE_ITEM_UID).findOne({
      where: mergeTenantWhere({ id: feeItemId, feeSheet: { id: { $eq: feeSheetId } } }, tenantId),
      populate: {
        learner: { select: ['id', 'code', 'fullName'] },
        feeSheet: { select: ['id', 'itemName'] },
      },
    });
    if (!row) return ctx.notFound('Fee item not found');
    try {
      const values = validateFeeItemInput({
        quantity: body.quantity !== undefined ? body.quantity : row.quantity,
        unitPrice: body.unitPrice !== undefined ? body.unitPrice : row.unitPrice,
        discountPercent: body.discountPercent !== undefined ? body.discountPercent : row.discountPercent,
        discountAmount: body.discountAmount !== undefined ? body.discountAmount : row.discountAmount,
        itemName: Object.prototype.hasOwnProperty.call(body, 'itemName') ? body.itemName : row.itemName,
      });
      const updated = await strapi.db.query(FEE_ITEM_UID).update({
        where: { id: row.id },
        data: {
          quantity: values.quantity,
          unitPrice: values.unitPrice,
          discountPercent: values.discountPercent,
          discountAmount: values.discountAmount,
          itemName: values.itemName,
          note: Object.prototype.hasOwnProperty.call(body, 'note') ? toText(body.note) || null : row.note,
        },
        populate: {
          learner: { select: ['id', 'code', 'fullName'] },
          feeSheet: { select: ['id', 'itemName'] },
        },
      });
      ctx.body = { data: normalizeFeeItem(updated, await getPaidAmount(updated.id)) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Failed to update fee item');
    }
  },

  async deleteForFeeSheet(ctx: any) {
    if (!(await requireAuthenticatedUser(ctx))) return;
    const tenantId = resolveCurrentTenantId(ctx);
    const feeSheetId = Number(ctx.params?.id);
    const feeItemId = Number(ctx.params?.feeItemId);
    const row = await strapi.db.query(FEE_ITEM_UID).findOne({
      where: mergeTenantWhere({ id: feeItemId, feeSheet: { id: { $eq: feeSheetId } } }, tenantId),
    });
    if (!row) return ctx.notFound('Fee item not found');
    const allocationCount = await strapi.db.query(PAYMENT_ALLOCATION_UID).count({
      where: { feeItem: { id: { $eq: row.id } }, status: { $ne: 'reversed' } },
    });
    if (allocationCount > 0) return ctx.badRequest('Fee item has active payment allocations and cannot be deleted');
    await strapi.db.query(FEE_ITEM_UID).delete({ where: { id: row.id } });
    ctx.body = { data: { id: row.id } };
  },
};
