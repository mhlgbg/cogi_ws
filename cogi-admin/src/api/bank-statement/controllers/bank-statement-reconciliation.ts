import { resolveCurrentTenantId, toPositiveInt, toText } from '../../../utils/tenant-scope';
import {
  confirmStatementTransactions,
  listBankStatementBatches,
  getBankStatementBatchDetail,
  listPendingStatements,
  markStatementNotFee,
  previewBankStatement,
  processStatementTransactionWithPayment,
  recheckStatementTransaction,
  restoreStatementTransaction,
  processStatementTransactionManually,
  saveBankStatementPreview,
  selectStatementTransactions,
} from '../services/bank-statement-reconciliation';
import { UploadedFileLike } from '../services/techcombank-parser';
import { sendStoredFileResponse } from '../../../utils/file-asset-delivery';

function readFile(files: any): UploadedFileLike | null {
  if (!files) return null;
  const raw = files.file || files.files || files;
  const list = Array.isArray(raw) ? raw : [raw];
  return list.find((item: any) => item && typeof item === 'object') || null;
}

function userLabel(ctx: any) {
  return String(ctx.state?.user?.username || ctx.state?.user?.email || ctx.state?.user?.id || 'unknown');
}

export default {
  async preview(ctx: any) {
    const file = readFile(ctx.request?.files);
    if (!file) return ctx.badRequest('File sao kê là bắt buộc');
    try {
      const result = await previewBankStatement({
        tenantId: Number(resolveCurrentTenantId(ctx)),
        file,
        importedBy: userLabel(ctx),
        paymentProfileId: ctx.request?.body?.paymentProfileId ? Number(ctx.request.body.paymentProfileId) : null,
        uploadedById: Number(ctx.state?.user?.id || 0) || null,
      });
      ctx.body = { data: result };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể đọc sao kê');
    }
  },

  async save(ctx: any) {
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    try {
      const batch = await saveBankStatementPreview({
        tenantId: Number(resolveCurrentTenantId(ctx)),
        previewToken: toText(body.previewToken),
        paymentProfileId: Number(body.paymentProfileId),
        userLabel: userLabel(ctx),
      });
      ctx.body = { data: batch };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể lưu sao kê');
    }
  },

  async pending(ctx: any) {
    try {
      ctx.body = await listPendingStatements(Number(resolveCurrentTenantId(ctx)), ctx.query || {});
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể tải giao dịch chờ đối soát');
    }
  },

  async batches(ctx: any) {
    try {
      ctx.body = await listBankStatementBatches(Number(resolveCurrentTenantId(ctx)), ctx.query || {});
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể tải lịch sử import');
    }
  },

  async batchDetail(ctx: any) {
    const id = toPositiveInt(ctx.params?.id, 0);
    if (!id) return ctx.badRequest('Batch id is invalid');
    try {
      ctx.body = { data: await getBankStatementBatchDetail(Number(resolveCurrentTenantId(ctx)), id) };
    } catch (error: any) {
      return ctx.notFound(error?.message || 'Không tìm thấy đợt import');
    }
  },

  async downloadBatchFile(ctx: any) {
    const id = toPositiveInt(ctx.params?.id, 0);
    if (!id) return ctx.badRequest('Batch id is invalid');
    const tenantId = Number(resolveCurrentTenantId(ctx));
    const batch = await strapi.db.query('api::bank-statement-batch.bank-statement-batch' as any).findOne({
      where: { id, tenant: { id: { $eq: tenantId } } },
      populate: {
        originalFile: {
          populate: { tenant: { select: ['id', 'code'] } },
        },
      },
    });
    const file = batch?.originalFile;
    if (!file?.id) return ctx.notFound('File gốc không được lưu cho đợt import này');
    if (Number(file.tenant?.id || file.tenant) !== tenantId || file.status === 'DELETED' || file.isDeleted === true) {
      return ctx.notFound('File gốc không còn tồn tại');
    }
    try {
      await sendStoredFileResponse(ctx, file, { downloadFileName: file.originalName || batch.fileName });
    } catch (error: any) {
      if (error?.message === 'File not found') return ctx.notFound('File gốc không còn tồn tại');
      return ctx.internalServerError('Không thể tải file gốc');
    }
  },

  async selection(ctx: any) {
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((value: number) => Number.isInteger(value) && value > 0) : [];
    try {
      await selectStatementTransactions(Number(resolveCurrentTenantId(ctx)), ids, body.selected === true);
      ctx.body = { data: { ids, selected: body.selected === true } };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể cập nhật lựa chọn');
    }
  },

  async confirm(ctx: any) {
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter((value: number) => Number.isInteger(value) && value > 0) : [];
    try {
      ctx.body = { data: await confirmStatementTransactions(Number(resolveCurrentTenantId(ctx)), ids, userLabel(ctx)) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể xác nhận giao dịch');
    }
  },

  async markNotFee(ctx: any) {
    const id = toPositiveInt(ctx.params?.id, 0);
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    if (!id) return ctx.badRequest('Transaction id is invalid');
    if (!toText(body.reason)) return ctx.badRequest('Lý do là bắt buộc');
    try {
      await markStatementNotFee(Number(resolveCurrentTenantId(ctx)), id, toText(body.reason), userLabel(ctx));
      ctx.body = { data: { id } };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể phân loại giao dịch');
    }
  },

  async linkPayment(ctx: any) {
    const id = toPositiveInt(ctx.params?.id, 0);
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    const paymentId = toPositiveInt(body.paymentId, 0);
    if (!id || !paymentId) return ctx.badRequest('Transaction và Payment là bắt buộc');
    try {
      const row = await processStatementTransactionManually({
        tenantId: Number(resolveCurrentTenantId(ctx)),
        transactionId: id,
        paymentId,
        userLabel: userLabel(ctx),
      });
      ctx.body = { data: row };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể liên kết Payment');
    }
  },

  async processManual(ctx: any) {
    const id = toPositiveInt(ctx.params?.id, 0);
    const body = ctx.request?.body?.data || ctx.request?.body || {};
    if (!id) return ctx.badRequest('Transaction id is invalid');
    try {
      const payment = await processStatementTransactionWithPayment({
        tenantId: Number(resolveCurrentTenantId(ctx)),
        transactionId: id,
        learnerId: toPositiveInt(body.learnerId, 0) || 0,
        allocations: Array.isArray(body.allocations) ? body.allocations : [],
        note: toText(body.note),
        userLabel: userLabel(ctx),
      });
      ctx.body = { data: payment };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể xử lý giao dịch sao kê');
    }
  },

  async recheck(ctx: any) {
    const id = toPositiveInt(ctx.params?.id, 0);
    if (!id) return ctx.badRequest('Transaction id is invalid');
    try {
      ctx.body = { data: await recheckStatementTransaction(Number(resolveCurrentTenantId(ctx)), id, userLabel(ctx)) };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể đối chiếu lại');
    }
  },

  async restore(ctx: any) {
    const id = toPositiveInt(ctx.params?.id, 0);
    if (!id) return ctx.badRequest('Transaction id is invalid');
    try {
      await restoreStatementTransaction(Number(resolveCurrentTenantId(ctx)), id, userLabel(ctx));
      ctx.body = { data: { id } };
    } catch (error: any) {
      return ctx.badRequest(error?.message || 'Không thể đưa giao dịch trở lại');
    }
  },
};
