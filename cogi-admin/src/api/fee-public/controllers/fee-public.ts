import { resolveCurrentTenantId } from '../../../utils/tenant-scope';

const TENANT_UID = 'api::tenant.tenant';
const CLASS_UID = 'api::class.class';
const ENROLLMENT_UID = 'api::enrollment.enrollment';
const FEE_SHEET_UID = 'api::fee-sheet.fee-sheet';
const FEE_ITEM_UID = 'api::fee-item.fee-item';
const PAYMENT_ALLOC_UID = 'api::payment-allocation.payment-allocation';
const PAYMENT_PROFILE_UID = 'api::payment-profile.payment-profile';
const TENANT_CONFIG_UID = 'api::tenant-config.tenant-config';

function text(value: unknown) {
  return value === null || value === undefined ? '' : String(value).trim();
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function findSelectedPaymentProfile(tenantId: number | string, lookup: any) {
  if (!lookup.paymentProfileId) return null;
  return await strapi.db.query(PAYMENT_PROFILE_UID).findOne({
    where: {
      id: lookup.paymentProfileId,
      tenant: { id: { $eq: tenantId } },
      isActive: true,
      paymentMethod: { $eq: 'bank_transfer' },
    },
  });
}

function resolveVietQrBankCode(profile: any) {
  const bankCode = text(profile?.bankCode).toUpperCase();
  const bankName = text(profile?.bankName).toLowerCase();
  if (bankCode === 'TECH' || bankCode === 'TCB' || bankCode === 'TECHCOMBANK' || bankName.includes('techcombank')) return 'TCB';
  if (/^[A-Z0-9]{2,10}$/.test(bankCode)) return bankCode;
  return '';
}

function isPaymentProfileValid(profile: any) {
  return Boolean(profile?.accountNumber && profile?.accountHolder && resolveVietQrBankCode(profile));
}

function buildVietQrImageUrl(profile: any, amount: number, transferContent: string) {
  const bankCode = resolveVietQrBankCode(profile);
  const accountNumber = text(profile?.accountNumber).replace(/\s/g, '');
  if (!bankCode || !accountNumber || !Number.isFinite(amount) || amount <= 0) return '';
  const params = new URLSearchParams({
    amount: String(Math.round(amount)),
    addInfo: text(transferContent),
  });
  return `https://img.vietqr.io/image/${encodeURIComponent(bankCode)}-${encodeURIComponent(accountNumber)}-print.png?${params.toString()}`;
}

async function resolveTenantId(ctx: any) {
  const tenantCode = text(ctx.query?.tenantCode);
  if (tenantCode) {
    const tenant = await strapi.db.query(TENANT_UID).findOne({
      where: { code: { $eqi: tenantCode } },
      select: ['id', 'code', 'name', 'shortName', 'settings'],
    });
    if (!tenant) throw new Error('Tenant not found');
    return tenant;
  }
  const tenantId = resolveCurrentTenantId(ctx);
  const tenant = await strapi.db.query(TENANT_UID).findOne({
    where: { id: tenantId },
    select: ['id', 'code', 'name', 'shortName', 'settings'],
  });
  if (!tenant) throw new Error('Tenant not found');
  return tenant;
}

function readFeeLookupConfig(tenant: any, config: any) {
  const settings = tenant?.settings && typeof tenant.settings === 'object' ? tenant.settings : {};
  const feeSettings = settings.feeLookup && typeof settings.feeLookup === 'object' ? settings.feeLookup : settings;
  const json = config?.jsonContent && typeof config.jsonContent === 'object' ? config.jsonContent : {};
  const enabled = Object.prototype.hasOwnProperty.call(json, 'enabled')
    ? json.enabled === true
    : feeSettings.enabled !== false;
  return {
    enabled,
    accessToken: text(json.accessToken !== undefined ? json.accessToken : feeSettings.accessToken),
    transferTemplate: text(json.transferContentTemplate !== undefined ? json.transferContentTemplate : (feeSettings.transferContentTemplate || '{learnerCode}')) || '{learnerCode}',
    paymentProfileId: Number(json.paymentProfileId !== undefined ? json.paymentProfileId : feeSettings.paymentProfileId || 0) || null,
    paymentInstruction: text(json.paymentInstruction !== undefined ? json.paymentInstruction : feeSettings.paymentInstruction),
    reconciliationNotice: text(json.reconciliationNotice !== undefined ? json.reconciliationNotice : feeSettings.reconciliationNotice),
    supportContact: text(json.supportContact !== undefined ? json.supportContact : feeSettings.supportContact),
  };
}

function normalizeTransferredName(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, '').toUpperCase();
}

function buildTransferContent(template: string, learner: any) {
  return text(template)
    .split('{learnerCode}').join(text(learner.code))
    .split('{fullName}').join(normalizeTransferredName(text(learner.fullName)))
    .trim();
}

async function getPaidAmount(feeItemId: number) {
  const allocations = await strapi.db.query(PAYMENT_ALLOC_UID).findMany({
    where: {
      feeItem: { id: { $eq: feeItemId } },
      status: { $ne: 'reversed' },
    },
    select: ['amount'],
  });
  return roundMoney((allocations || []).reduce((sum: number, row: any) => sum + (Number(row.amount) || 0), 0));
}

export default {
  async config(ctx: any) {
    try {
      ctx.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      const tenant = await resolveTenantId(ctx);
      const config = await strapi.db.query(TENANT_CONFIG_UID).findOne({
        where: {
          tenant: { id: { $eq: tenant.id } },
          key: { $eq: 'fee_lookup' },
        },
      });
      const lookup = readFeeLookupConfig(tenant, config);
      const suppliedToken = text(ctx.query?.accessToken);
      if (lookup.accessToken && suppliedToken !== lookup.accessToken) {
        return ctx.forbidden('Fee lookup access is restricted');
      }
      if (!lookup.enabled) return ctx.forbidden('Fee lookup is disabled');
      const profile = await findSelectedPaymentProfile(tenant.id, lookup);
      const validProfile = isPaymentProfileValid(profile) ? profile : null;
      ctx.body = {
        data: {
          enabled: true,
          tenantName: tenant.name || tenant.shortName || tenant.code,
          unitName: tenant.name || tenant.shortName || tenant.code,
          logoUrl: tenant.logo?.url || tenant.siteLogo?.url || null,
          supportPhone: text(validProfile?.supportPhone || lookup.supportContact),
          supportEmail: text(validProfile?.supportEmail),
          paymentInstruction: text(validProfile?.paymentInstruction || lookup.paymentInstruction),
          reconciliationNotice: lookup.reconciliationNotice,
          bankConfigured: Boolean(validProfile),
          bankName: text(validProfile?.bankName),
          accountNumber: text(validProfile?.accountNumber),
          accountHolder: text(validProfile?.accountHolder),
          transferTemplate: lookup.transferTemplate,
        },
      };
    } catch (error: any) {
      return ctx.notFound(error?.message || 'Tenant not found');
    }
  },

  async listLearners(ctx: any) {
    try {
      ctx.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      const tenant = await resolveTenantId(ctx);
      const config = await strapi.db.query(TENANT_CONFIG_UID).findOne({
        where: { tenant: { id: { $eq: tenant.id } }, key: { $eq: 'fee_lookup' } },
      });
      const lookup = readFeeLookupConfig(tenant, config);
      if (!lookup.enabled) return ctx.forbidden('Fee lookup is disabled');
      if (lookup.accessToken && text(ctx.query?.accessToken) !== lookup.accessToken) return ctx.forbidden('Fee lookup access is restricted');

      const classCode = text(ctx.params?.classCode);
      if (!classCode) return ctx.badRequest('classCode is required');
      const classEntity = await strapi.db.query(CLASS_UID).findOne({
        where: {
          tenant: { id: { $eq: tenant.id } },
          classCode: { $eqi: classCode },
        },
        select: ['id', 'name', 'classCode'],
      });
      if (!classEntity) return ctx.notFound('Class not found');

      const enrollments = await strapi.db.query(ENROLLMENT_UID).findMany({
        where: {
          tenant: { id: { $eq: tenant.id } },
          class: { id: { $eq: classEntity.id } },
        },
        populate: { learner: { select: ['id', 'code', 'fullName'] } },
      });

      const uniqueLearners = new Map<string, { id: number; code: string; fullName: string }>();
      for (const enrollment of enrollments || []) {
        const status = text((enrollment as any).enrollmentStatus).toLowerCase();
        if (status && status !== 'active') continue;
        const learner = enrollment?.learner;
        if (!learner?.id) continue;
        uniqueLearners.set(String(learner.id), {
          id: Number(learner.id),
          code: text(learner.code),
          fullName: text(learner.fullName),
        });
      }
      const learners = [];
      for (const learner of uniqueLearners.values()) {
        const items = await strapi.db.query(FEE_ITEM_UID).findMany({
          where: {
            tenant: { id: { $eq: tenant.id } },
            learner: { id: { $eq: learner.id } },
            feeSheet: { isPubliclyPublished: true },
          },
          populate: { feeSheet: { select: ['id', 'itemName', 'feeSheetStatus', 'isPubliclyPublished'] } },
        });
        let remaining = 0;
        for (const item of items || []) {
          if (!item?.feeSheet?.isPubliclyPublished) continue;
          if (text(item?.feeSheet?.feeSheetStatus).toLowerCase() === 'draft') continue;
          const paid = await getPaidAmount(Number(item.id));
          remaining += roundMoney(Math.max(0, Number(item.amount || 0) - paid));
        }
        if (remaining > 0) learners.push({ code: text(learner.code), fullName: text(learner.fullName), remaining });
      }
      learners.sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
      ctx.body = {
        data: {
          class: { code: classEntity.classCode, name: classEntity.name },
          statistics: {
            totalLearners: uniqueLearners.size,
            learnersInDebt: learners.length,
          },
          learners,
        },
      };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Failed to load fee lookup');
    }
  },

  async detail(ctx: any) {
    try {
      ctx.set('Cache-Control', 'no-store, no-cache, must-revalidate');
      const tenant = await resolveTenantId(ctx);
      const classCode = text(ctx.params?.classCode);
      const learnerCode = text(ctx.params?.learnerCode);
      const accessToken = text(ctx.query?.accessToken);
      const config = await strapi.db.query(TENANT_CONFIG_UID).findOne({
        where: { tenant: { id: { $eq: tenant.id } }, key: { $eq: 'fee_lookup' } },
      });
      const lookup = readFeeLookupConfig(tenant, config);
      if (!lookup.enabled) return ctx.forbidden('Fee lookup is disabled');
      if (lookup.accessToken && accessToken !== lookup.accessToken) return ctx.forbidden('Fee lookup access is restricted');

      const classEntity = await strapi.db.query(CLASS_UID).findOne({
        where: { tenant: { id: { $eq: tenant.id } }, classCode: { $eqi: classCode } },
        select: ['id', 'name', 'classCode'],
      });
      if (!classEntity) return ctx.notFound('Class not found');
      const learner = await strapi.db.query('api::learner.learner').findOne({
        where: { tenant: { id: { $eq: tenant.id } }, code: { $eqi: learnerCode } },
        select: ['id', 'code', 'fullName'],
      });
      if (!learner) return ctx.notFound('Learner not found');
      const enrollmentRows = await strapi.db.query(ENROLLMENT_UID).findMany({
        where: {
          tenant: { id: { $eq: tenant.id } },
          class: { id: { $eq: classEntity.id } },
          learner: { id: { $eq: learner.id } },
        },
        select: ['id', 'enrollmentStatus'],
      });
      const enrollment = (enrollmentRows || []).find((row: any) => {
        const status = text(row.enrollmentStatus).toLowerCase();
        return !status || status === 'active';
      });
      if (!enrollment) return ctx.notFound('Learner is not in this class');

      const items = await strapi.db.query(FEE_ITEM_UID).findMany({
        where: {
          tenant: { id: { $eq: tenant.id } },
          learner: { id: { $eq: learner.id } },
          feeSheet: { isPubliclyPublished: true },
        },
        populate: { feeSheet: { select: ['id', 'name', 'itemName', 'period', 'feeSheetStatus', 'isPubliclyPublished'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const fees = [];
      let remainingTotal = 0;
      for (const item of items || []) {
        if (!item?.feeSheet?.isPubliclyPublished) continue;
        if (text(item?.feeSheet?.feeSheetStatus).toLowerCase() === 'draft') continue;
        const paid = await getPaidAmount(Number(item.id));
        const amount = roundMoney(Number(item.amount || 0));
        const remaining = roundMoney(Math.max(0, amount - paid));
        if (remaining <= 0) continue;
        const effectiveName = text(item.itemName) || text(item.feeSheet?.itemName) || text(item.feeSheet?.name);
        remainingTotal += remaining;
        fees.push({
          id: Number(item.id),
          name: effectiveName,
          period: text(item.feeSheet?.period),
          quantity: Number(item.quantity || 0),
          unitPrice: roundMoney(Number(item.unitPrice || 0)),
          discountPercent: roundMoney(Number(item.discountPercent || 0)),
          discountAmount: roundMoney(Number(item.discountAmount || 0)),
          amount,
          paid,
          remaining,
        });
      }
      const profile = await findSelectedPaymentProfile(tenant.id, lookup);
      const validProfile = isPaymentProfileValid(profile) ? profile : null;
      const transferContent = buildTransferContent(lookup.transferTemplate, learner);
      const qrDataUrl = validProfile
        ? buildVietQrImageUrl(validProfile, remainingTotal, transferContent)
        : '';
      ctx.body = {
        data: {
          tenantName: tenant.name || tenant.shortName || tenant.code,
          class: { code: classEntity.classCode, name: classEntity.name },
          learner: { code: text(learner.code), fullName: text(learner.fullName) },
          remainingTotal: roundMoney(remainingTotal),
          fees,
          payment: validProfile ? {
            bankName: text(validProfile.bankName),
            bankCode: text(validProfile.bankCode),
            accountNumber: text(validProfile.accountNumber),
            accountHolder: text(validProfile.accountHolder),
            transferContent,
            paymentInstruction: text(validProfile.paymentInstruction || lookup.paymentInstruction),
            reconciliationNotice: lookup.reconciliationNotice,
            supportPhone: text(validProfile.supportPhone || lookup.supportContact),
            supportEmail: text(validProfile.supportEmail),
            qrDataUrl,
          } : null,
        },
      };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Failed to load fee detail');
    }
  },
};
