import { mergeTenantWhere, resolveCurrentTenantId, toPositiveInt, toText } from '../../../utils/tenant-scope';
import {
	addPaymentAllocations,
	cancelPayment,
	createManualPayment,
	getLearnerDebt,
	reversePaymentAllocation,
	updatePaymentInformation,
} from '../services/payment-management';

async function resolveUserFromJwt(ctx: any) {
	try {
		const authHeader = ctx.request?.headers?.authorization || ctx.request?.header?.authorization || '';
		const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
			? authHeader.slice(7).trim()
			: '';

		if (!token) return null;

		const jwtService = strapi.plugin('users-permissions')?.service('jwt');
		if (!jwtService) return null;

		const decoded = await jwtService.verify(token);
		const userId = Number(decoded?.id);
		if (!Number.isInteger(userId) || userId <= 0) return null;

		return strapi.db.query('plugin::users-permissions.user').findOne({
			where: { id: userId },
			select: ['id', 'username', 'email', 'blocked'],
		});
	} catch {
		return null;
	}
}

async function requireAuthenticatedUser(ctx: any) {
	let authUser = ctx.state?.user;
	if (!authUser?.id) {
		authUser = await resolveUserFromJwt(ctx);
		if (authUser?.id) ctx.state.user = authUser;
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

async function getTableColumns(tableName: string): Promise<Set<string>> {
	const rows = await strapi.db.connection('information_schema.columns')
		.select('column_name')
		.where({ table_schema: 'public', table_name: tableName });

	return new Set(rows.map((row: { column_name: string }) => row.column_name));
}

function hasRequiredColumns(columns: Set<string>, requiredColumns: string[]) {
	return requiredColumns.every((columnName) => columns.has(columnName));
}

function toOptionalPositiveInt(value: unknown): number | null {
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function toMoney(value: unknown) {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeMethod(value: unknown) {
	const normalized = toText(value).toLowerCase();
	if (['cash', 'transfer', 'other'].includes(normalized)) return normalized;
	return '';
}

function resolveVietQrBankCode(profile: any) {
	const bankCode = toText(profile?.bankCode).toUpperCase();
	const bankName = toText(profile?.bankName).toLowerCase();
	if (bankCode === 'TECH' || bankCode === 'TCB' || bankCode === 'TECHCOMBANK' || bankName.includes('techcombank')) return 'TCB';
	if (/^[A-Z0-9]{2,10}$/.test(bankCode)) return bankCode;
	return '';
}

function buildPaymentListWhere(filters: {
	tenantId: number | string;
	keyword: string;
	method: string;
	dateFrom: string;
	dateTo: string;
	status: string;
	account: string;
	allocationStatus: string;
	source: string;
}) {
	const clauses = ['tenant_link.tenant_id = ?'];
	const params: Array<string | number> = [filters.tenantId];

	if (filters.keyword) {
		clauses.push(`(
			LOWER(COALESCE(NULLIF(learner.full_name, ''), NULLIF(learner.code, ''), '')) LIKE ?
			OR LOWER(COALESCE(p.note, '')) LIKE ?
			OR LOWER(COALESCE(p.code, '')) LIKE ?
			OR LOWER(COALESCE(p.external_ref, '')) LIKE ?
			OR LOWER(COALESCE(p.transfer_content, '')) LIKE ?
		)`);
		params.push(`%${filters.keyword.toLowerCase()}%`, `%${filters.keyword.toLowerCase()}%`, `%${filters.keyword.toLowerCase()}%`, `%${filters.keyword.toLowerCase()}%`, `%${filters.keyword.toLowerCase()}%`);
	}

	if (filters.method) {
		clauses.push('LOWER(COALESCE(p.method, ?)) = ?');
		params.push('cash', filters.method);
	}

	if (filters.dateFrom) {
		clauses.push('p.payment_date >= ?');
		params.push(filters.dateFrom);
	}

	if (filters.dateTo) {
		clauses.push('p.payment_date <= ?');
		params.push(filters.dateTo);
	}
	if (filters.status) {
		clauses.push('LOWER(COALESCE(p.processing_status, ?)) = ?');
		params.push('received', filters.status);
	}
	if (filters.source) {
		clauses.push('LOWER(COALESCE(p.source, ?)) = ?');
		params.push('manual', filters.source);
	}
	if (filters.account) {
		clauses.push(`(
			LOWER(COALESCE(p.received_account_number_snapshot, '')) LIKE ?
			OR LOWER(COALESCE(p.received_bank_name_snapshot, '')) LIKE ?
		)`);
		params.push(`%${filters.account.toLowerCase()}%`, `%${filters.account.toLowerCase()}%`);
	}
	if (filters.allocationStatus === 'unallocated') {
		clauses.push('COALESCE(allocation_summary.allocated_amount, 0) <= 0');
	} else if (filters.allocationStatus === 'partial') {
		clauses.push('COALESCE(allocation_summary.allocated_amount, 0) > 0 AND COALESCE(allocation_summary.allocated_amount, 0) < COALESCE(p.amount, 0)');
	} else if (filters.allocationStatus === 'allocated') {
		clauses.push('COALESCE(allocation_summary.allocated_amount, 0) >= COALESCE(p.amount, 0) AND COALESCE(p.amount, 0) > 0');
	}

	return {
		whereSql: `WHERE ${clauses.join(' AND ')}`,
		params,
	};
}

function normalizePaymentRow(row: any) {
	const allocatedAmount = toMoney(row?.allocated_amount);
	const amount = toMoney(row?.amount);
	const allocationStatus = row?.processing_status === 'cancelled'
		? 'cancelled'
		: allocatedAmount <= 0 ? 'unallocated' : (allocatedAmount >= amount ? 'allocated' : 'partial');
	return {
		id: row?.id,
		code: row?.code || '',
		externalRef: row?.external_ref || '',
		transferContent: row?.transfer_content || '',
		source: row?.source || 'manual',
		status: row?.processing_status || 'received',
		receivedAccountNumber: row?.received_account_number_snapshot || '',
		receivedBankName: row?.received_bank_name_snapshot || '',
		learner: {
			id: row?.learner_id,
			name: row?.learner_name || '',
		},
		amount,
		paymentDate: row?.payment_date || null,
		method: row?.method || 'cash',
		note: row?.note || '',
		allocationCount: Number(row?.allocation_count || 0),
		allocatedAmount,
		allocationStatus,
		unallocatedAmount: toMoney(row?.unallocated_amount),
	};
}

function normalizeAllocationRow(row: any) {
	return {
		id: row?.id,
		amount: toMoney(row?.allocation_amount),
		status: row?.allocation_status || 'active',
		allocatedAt: row?.allocated_at || null,
		allocatedBy: row?.allocated_by || '',
		reversedAt: row?.reversed_at || null,
		reversedBy: row?.reversed_by || '',
		reversalReason: row?.reversal_reason || '',
		feeItem: {
			id: row?.fee_item_id,
			learnerName: row?.fee_item_learner_name || '',
			className: row?.class_name || '',
			feeSheetName: row?.fee_sheet_name || '',
			feeItemAmount: toMoney(row?.fee_item_amount),
			feeItemPaidAmount: toMoney(row?.fee_item_paid_amount),
			feeItemRemaining: toMoney(row?.fee_item_remaining),
			status: row?.fee_item_status || 'unpaid',
		},
	};
}

function buildAllocationJoinSql() {
	return `
		FROM payment_allocations allocation
		INNER JOIN payment_allocations_payment_lnk allocation_payment_link
			ON allocation_payment_link.payment_allocation_id = allocation.id
		INNER JOIN payment_allocations_tenant_lnk allocation_tenant_link
			ON allocation_tenant_link.payment_allocation_id = allocation.id
		INNER JOIN payment_allocations_fee_item_lnk allocation_fee_item_link
			ON allocation_fee_item_link.payment_allocation_id = allocation.id
		INNER JOIN fee_items fee_item
			ON fee_item.id = allocation_fee_item_link.fee_item_id
		INNER JOIN fee_items_fee_sheet_lnk fee_item_fee_sheet_link
			ON fee_item_fee_sheet_link.fee_item_id = fee_item.id
		INNER JOIN fee_sheets fee_sheet
			ON fee_sheet.id = fee_item_fee_sheet_link.fee_sheet_id
	`;
}

export default {
	async tracking(ctx: any) {
		if (!(await requireAuthenticatedUser(ctx))) return;

		const tenantId = resolveCurrentTenantId(ctx);
		const query = (ctx.query || {}) as Record<string, unknown>;
		const page = toPositiveInt(query.page, 1);
		const pageSize = Math.min(100, toPositiveInt(query.pageSize, 20));
		const offset = (page - 1) * pageSize;
		const keyword = toText(query.keyword);
		const method = normalizeMethod(query.method);
		const dateFrom = toText(query.dateFrom);
		const dateTo = toText(query.dateTo);
		const status = toText(query.status).toLowerCase();
		const account = toText(query.account);
		const allocationStatus = toText(query.allocationStatus).toLowerCase();
		const source = toText(query.source).toLowerCase();

		try {
			const { whereSql, params } = buildPaymentListWhere({ tenantId, keyword, method, dateFrom, dateTo, status, account, allocationStatus, source });
			const joinSql = `
				FROM payments p
				LEFT JOIN payments_learner_lnk learner_link
					ON learner_link.payment_id = p.id
				LEFT JOIN learners learner
					ON learner.id = learner_link.learner_id
				INNER JOIN payments_tenant_lnk tenant_link
					ON tenant_link.payment_id = p.id
				LEFT JOIN (
					SELECT
						allocation_payment_link.payment_id AS payment_id,
						COUNT(allocation.id) AS allocation_count,
						COALESCE(SUM(COALESCE(allocation.amount, 0)), 0) AS allocated_amount
					FROM payment_allocations allocation
					INNER JOIN payment_allocations_payment_lnk allocation_payment_link
						ON allocation_payment_link.payment_allocation_id = allocation.id
					INNER JOIN payment_allocations_tenant_lnk allocation_tenant_link
						ON allocation_tenant_link.payment_allocation_id = allocation.id
					WHERE allocation_tenant_link.tenant_id = ?
						AND COALESCE(allocation.status, 'active') <> 'reversed'
					GROUP BY allocation_payment_link.payment_id
				) allocation_summary
					ON allocation_summary.payment_id = p.id
			`;

			const baseParams = [tenantId, ...params];

			const rowsSql = `
				SELECT
					p.id,
					p.code,
					p.external_ref,
					p.transfer_content,
					p.source,
					p.processing_status,
					p.received_account_number_snapshot,
					p.received_bank_name_snapshot,
					p.edit_history,
					learner.id AS learner_id,
					COALESCE(NULLIF(learner.full_name, ''), NULLIF(learner.code, ''), 'Learner #' || learner.id::text) AS learner_name,
					COALESCE(p.amount, 0) AS amount,
					p.payment_date,
					COALESCE(p.method, 'cash') AS method,
					COALESCE(p.note, '') AS note,
					COALESCE(allocation_summary.allocation_count, 0) AS allocation_count,
					COALESCE(allocation_summary.allocated_amount, 0) AS allocated_amount,
					GREATEST(COALESCE(p.amount, 0) - COALESCE(allocation_summary.allocated_amount, 0), 0) AS unallocated_amount
				${joinSql}
				${whereSql}
				ORDER BY p.payment_date DESC, p.id DESC
				LIMIT ? OFFSET ?
			`;

			const summarySql = `
				SELECT
					COUNT(DISTINCT p.id) AS total,
					COALESCE(SUM(CASE WHEN COALESCE(p.processing_status, 'received') <> 'cancelled' THEN COALESCE(p.amount, 0) ELSE 0 END), 0) AS total_amount,
					COALESCE(SUM(CASE WHEN COALESCE(p.processing_status, 'received') <> 'cancelled' THEN COALESCE(allocation_summary.allocated_amount, 0) ELSE 0 END), 0) AS total_allocated,
					COALESCE(SUM(CASE WHEN COALESCE(p.processing_status, 'received') <> 'cancelled' THEN GREATEST(COALESCE(p.amount, 0) - COALESCE(allocation_summary.allocated_amount, 0), 0) ELSE 0 END), 0) AS total_unallocated
				${joinSql}
				${whereSql}
			`;

			const [rowsResult, summaryResult] = await Promise.all([
				strapi.db.connection.raw(rowsSql, [...baseParams, pageSize, offset]),
				strapi.db.connection.raw(summarySql, baseParams),
			]);

			const rows = Array.isArray((rowsResult as any)?.rows) ? (rowsResult as any).rows : [];
			const summaryRow = (summaryResult as any)?.rows?.[0] || {};

			ctx.body = {
				data: rows.map(normalizePaymentRow),
				pagination: {
					page,
					pageSize,
					total: Number(summaryRow.total || 0),
				},
				summary: {
					totalAmount: toMoney(summaryRow.total_amount),
					totalAllocated: toMoney(summaryRow.total_allocated),
					totalUnallocated: toMoney(summaryRow.total_unallocated),
				},
			};
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Failed to load payments');
		}
	},

	async trackingDetail(ctx: any) {
		if (!(await requireAuthenticatedUser(ctx))) return;

		const tenantId = resolveCurrentTenantId(ctx);
		const paymentId = toOptionalPositiveInt(ctx.params?.id);
		if (!paymentId) {
			return ctx.badRequest('payment id is invalid');
		}

		try {
			const paymentResult = await strapi.db.connection.raw(
				`
					SELECT
						p.id,
						p.code,
						p.external_ref,
						p.transfer_content,
						p.source,
						p.processing_status,
						p.recorded_by,
						p.recorded_at,
						p.cancelled_at,
						p.cancelled_by,
						p.cancellation_reason,
						p.received_bank_code_snapshot,
						p.received_bank_name_snapshot,
						p.received_account_number_snapshot,
						p.received_account_holder_snapshot,
						p.edit_history,
						p.external_ref_aliases,
						(
							SELECT bst.id
							FROM bank_statement_transactions bst
							INNER JOIN bank_statement_transactions_payment_lnk bst_payment ON bst_payment.bank_statement_transaction_id = bst.id
							WHERE bst_payment.payment_id = p.id
							ORDER BY bst.id DESC
							LIMIT 1
						) AS bank_statement_transaction_id,
						(
							SELECT bsb.id
							FROM bank_statement_transactions bst
							INNER JOIN bank_statement_transactions_payment_lnk bst_payment ON bst_payment.bank_statement_transaction_id = bst.id
							INNER JOIN bank_statement_transactions_batch_lnk bst_batch ON bst_batch.bank_statement_transaction_id = bst.id
							INNER JOIN bank_statement_batches bsb ON bsb.id = bst_batch.bank_statement_batch_id
							WHERE bst_payment.payment_id = p.id
							ORDER BY bst.id DESC
							LIMIT 1
						) AS bank_statement_batch_id,
						(
							SELECT link.payment_profile_id
							FROM payments_received_payment_profile_lnk link
							WHERE link.payment_id = p.id
							LIMIT 1
						) AS received_payment_profile_id,
						learner.id AS learner_id,
						COALESCE(NULLIF(learner.full_name, ''), NULLIF(learner.code, ''), 'Learner #' || learner.id::text) AS learner_name,
						COALESCE(p.amount, 0) AS amount,
						p.payment_date,
						COALESCE(p.method, 'cash') AS method,
						COALESCE(p.note, '') AS note
					FROM payments p
					LEFT JOIN payments_learner_lnk learner_link
						ON learner_link.payment_id = p.id
					LEFT JOIN learners learner
						ON learner.id = learner_link.learner_id
					INNER JOIN payments_tenant_lnk tenant_link
						ON tenant_link.payment_id = p.id
					WHERE p.id = ? AND tenant_link.tenant_id = ?
					LIMIT 1
				`,
				[paymentId, tenantId],
			);

			const paymentRow = (paymentResult as any)?.rows?.[0];
			if (!paymentRow) {
				return ctx.notFound('Payment not found');
			}

			const allocationJoinSql = buildAllocationJoinSql();
			const allocationsResult = await strapi.db.connection.raw(
				`
					SELECT
						allocation.id,
						COALESCE(allocation.amount, 0) AS allocation_amount,
						COALESCE(allocation.status, 'active') AS allocation_status,
						allocation.allocated_at,
						allocation.allocated_by,
						allocation.reversed_at,
						allocation.reversed_by,
						allocation.reversal_reason,
						fee_item.id AS fee_item_id,
						COALESCE(NULLIF(fee_item.learner_name_snapshot, ''), 'Fee item #' || fee_item.id::text) AS fee_item_learner_name,
						'' AS class_name,
						COALESCE(fee_sheet.name, '') AS fee_sheet_name,
						COALESCE(fee_item.amount, 0) AS fee_item_amount,
						COALESCE((
							SELECT SUM(COALESCE(pa.amount, 0))
							FROM payment_allocations pa
							INNER JOIN payment_allocations_fee_item_lnk pa_fee_item_link
								ON pa_fee_item_link.payment_allocation_id = pa.id
							WHERE pa_fee_item_link.fee_item_id = fee_item.id
								AND COALESCE(pa.status, 'active') <> 'reversed'
						), 0) AS fee_item_paid_amount,
						GREATEST(COALESCE(fee_item.amount, 0) - COALESCE((
							SELECT SUM(COALESCE(pa.amount, 0))
							FROM payment_allocations pa
							INNER JOIN payment_allocations_fee_item_lnk pa_fee_item_link
								ON pa_fee_item_link.payment_allocation_id = pa.id
							WHERE pa_fee_item_link.fee_item_id = fee_item.id
								AND COALESCE(pa.status, 'active') <> 'reversed'
						), 0), 0) AS fee_item_remaining,
						COALESCE(fee_item.fee_item_payment_status, 'unpaid') AS fee_item_status
					${allocationJoinSql}
					WHERE allocation_payment_link.payment_id = ?
						AND allocation_tenant_link.tenant_id = ?
					ORDER BY allocation.id DESC
				`,
				[paymentId, tenantId],
			);

			const allocationRows = Array.isArray((allocationsResult as any)?.rows) ? (allocationsResult as any).rows : [];
			const allocations = allocationRows.map(normalizeAllocationRow);
			const allocatedAmount = allocations
				.filter((item) => item.status !== 'reversed')
				.reduce((sum, item) => sum + toMoney(item.amount), 0);
			const paymentAmount = toMoney(paymentRow.amount);
			const allocationStatus = paymentRow.processing_status === 'cancelled'
				? 'cancelled'
				: allocatedAmount <= 0 ? 'unallocated' : (allocatedAmount >= paymentAmount ? 'allocated' : 'partial');

			ctx.body = {
				data: {
					id: paymentRow.id,
					code: paymentRow.code || '',
					externalRef: paymentRow.external_ref || '',
					transferContent: paymentRow.transfer_content || '',
					source: paymentRow.source || 'manual',
					status: paymentRow.processing_status || 'received',
					recordedBy: paymentRow.recorded_by || '',
					recordedAt: paymentRow.recorded_at || null,
					cancelledAt: paymentRow.cancelled_at || null,
					cancelledBy: paymentRow.cancelled_by || '',
					cancellationReason: paymentRow.cancellation_reason || '',
					receivedBankCode: paymentRow.received_bank_code_snapshot || '',
					receivedBankName: paymentRow.received_bank_name_snapshot || '',
					receivedAccountNumber: paymentRow.received_account_number_snapshot || '',
					receivedAccountHolder: paymentRow.received_account_holder_snapshot || '',
					receivedPaymentProfileId: paymentRow.received_payment_profile_id || null,
					editHistory: Array.isArray(paymentRow.edit_history) ? paymentRow.edit_history : [],
					externalRefAliases: Array.isArray(paymentRow.external_ref_aliases) ? paymentRow.external_ref_aliases : [],
					bankStatementTransactionId: paymentRow.bank_statement_transaction_id || null,
					bankStatementBatchId: paymentRow.bank_statement_batch_id || null,
					learner: {
						id: paymentRow.learner_id,
						name: paymentRow.learner_name || '',
					},
					amount: paymentAmount,
					paymentDate: paymentRow.payment_date,
					method: paymentRow.method || 'cash',
					note: paymentRow.note || '',
					allocatedAmount,
					unallocatedAmount: Math.max(0, toMoney(paymentRow.amount) - allocatedAmount),
					allocationStatus,
					allocations,
				},
			};
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Failed to load payment detail');
		}
	},

	async learnerDebt(ctx: any) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const learnerId = Number(ctx.params?.learnerId);
		if (!Number.isInteger(learnerId) || learnerId <= 0) return ctx.badRequest('learnerId is invalid');
		try {
			ctx.body = { data: await getLearnerDebt(tenantId, learnerId) };
		} catch (error: any) {
			if (error?.status === 404) return ctx.notFound(error.message);
			return ctx.badRequest(error?.message || 'Failed to load learner debt');
		}
	},

	async createManual(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const body = ctx.request?.body?.data || ctx.request?.body || {};
		const learnerId = body.learnerId === null || body.learnerId === '' || body.learnerId === undefined
			? null
			: Number(body.learnerId);
		try {
			const payment = await createManualPayment({
				tenantId,
				learnerId: Number.isInteger(learnerId) && learnerId > 0 ? learnerId : null,
				amount: body.amount,
				paymentDate: body.paymentDate,
				method: body.method,
				externalRef: body.externalRef,
				transferContent: body.transferContent,
				note: body.note,
				allocations: Array.isArray(body.allocations) ? body.allocations : [],
				recordedBy: String(authUser.username || authUser.email || authUser.id),
				idempotencyKey: body.idempotencyKey,
				receivedPaymentProfileId: body.receivedPaymentProfileId,
				replacementForPaymentId: body.replacementForPaymentId,
			});
			ctx.body = { data: payment };
		} catch (error: any) {
			if (error?.status === 404) return ctx.notFound(error.message);
			if (error?.status === 409) return ctx.conflict(error.message);
			return ctx.badRequest(error?.message || 'Failed to create payment');
		}
	},

	async allocate(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const paymentId = Number(ctx.params?.id);
		const body = ctx.request?.body?.data || ctx.request?.body || {};
		const learnerId = Number(body.learnerId);
		if (!Number.isInteger(paymentId) || paymentId <= 0) return ctx.badRequest('payment id is invalid');
		if (!Number.isInteger(learnerId) || learnerId <= 0) return ctx.badRequest('learnerId is required');
		try {
			const payment = await addPaymentAllocations({
				tenantId,
				paymentId,
				learnerId,
				allocations: Array.isArray(body.allocations) ? body.allocations : [],
				recordedBy: String(authUser.username || authUser.email || authUser.id),
			});
			ctx.body = { data: payment };
		} catch (error: any) {
			if (error?.status === 404) return ctx.notFound(error.message);
			if (error?.status === 409) return ctx.conflict(error.message);
			return ctx.badRequest(error?.message || 'Failed to allocate payment');
		}
	},

	async reverseAllocation(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const paymentId = Number(ctx.params?.id);
		const allocationId = Number(ctx.params?.allocationId);
		const body = ctx.request?.body?.data || ctx.request?.body || {};
		if (!Number.isInteger(paymentId) || paymentId <= 0) return ctx.badRequest('payment id is invalid');
		if (!Number.isInteger(allocationId) || allocationId <= 0) return ctx.badRequest('allocation id is invalid');
		try {
			const payment = await reversePaymentAllocation({
				tenantId,
				paymentId,
				allocationId,
				reason: body.reason,
				recordedBy: String(authUser.username || authUser.email || authUser.id),
			});
			ctx.body = { data: payment };
		} catch (error: any) {
			if (error?.status === 404) return ctx.notFound(error.message);
			if (error?.status === 409) return ctx.conflict(error.message);
			return ctx.badRequest(error?.message || 'Failed to reverse allocation');
		}
	},

	async cancel(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const paymentId = Number(ctx.params?.id);
		const body = ctx.request?.body?.data || ctx.request?.body || {};
		if (!Number.isInteger(paymentId) || paymentId <= 0) return ctx.badRequest('payment id is invalid');
		try {
			const payment = await cancelPayment({
				tenantId,
				paymentId,
				reason: body.reason,
				recordedBy: String(authUser.username || authUser.email || authUser.id),
			});
			ctx.body = { data: payment };
		} catch (error: any) {
			if (error?.status === 404) return ctx.notFound(error.message);
			if (error?.status === 409) return ctx.conflict(error.message);
			return ctx.badRequest(error?.message || 'Failed to cancel payment');
		}
	},

	async updateInformation(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const paymentId = toOptionalPositiveInt(ctx.params?.id);
		if (!paymentId) return ctx.badRequest('payment id is invalid');
		const body = ctx.request?.body?.data || ctx.request?.body || {};
		try {
			const payment = await updatePaymentInformation({
				tenantId,
				paymentId,
				payload: body,
				editedBy: String(authUser.username || authUser.email || authUser.id),
			});
			ctx.body = { data: payment };
		} catch (error: any) {
			if (error?.status === 404) return ctx.notFound(error.message);
			if (error?.code) {
				ctx.status = error.status || 400;
				ctx.body = { error: error.message, code: error.code, details: error.details || null };
				return;
			}
			return ctx.badRequest(error?.message || 'Failed to update payment information');
		}
	},

	async receivedPaymentProfiles(ctx: any) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const feeConfig = await strapi.db.query('api::tenant-config.tenant-config').findOne({
			where: mergeTenantWhere({ key: { $eq: 'fee_lookup' } }, tenantId),
			select: ['id', 'jsonContent'],
		});
		const feeJson = feeConfig?.jsonContent && typeof feeConfig.jsonContent === 'object' ? feeConfig.jsonContent : {};
		const feeCollectionProfileId = Number(feeJson.paymentProfileId || 0) || null;
		const rows = await strapi.db.query('api::payment-profile.payment-profile').findMany({
			where: mergeTenantWhere({
				isActive: true,
				paymentMethod: { $eq: 'bank_transfer' },
			}, tenantId),
			orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
			select: ['id', 'name', 'code', 'bankCode', 'bankName', 'accountNumber', 'accountHolder', 'isActive', 'isDefault'],
		});
		ctx.body = {
			data: (rows || []).map((row: any) => ({
				id: Number(row.id),
				name: toText(row.name),
				code: toText(row.code),
				bankCode: toText(row.bankCode),
				bankName: toText(row.bankName),
				accountNumber: toText(row.accountNumber),
				accountHolder: toText(row.accountHolder),
				isDefault: row.isDefault === true,
				isFeeCollectionProfile: feeCollectionProfileId === Number(row.id),
			})),
		};
	},

	async feeCollectionConfig(ctx: any) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = resolveCurrentTenantId(ctx);
		try {
			const row = await strapi.db.query('api::tenant-config.tenant-config').findOne({
				where: mergeTenantWhere({ key: { $eq: 'fee_lookup' } }, tenantId),
			});
			const json = row?.jsonContent && typeof row.jsonContent === 'object' ? row.jsonContent : {};
			ctx.body = {
				data: {
					id: row?.id || null,
					enabled: json.enabled !== false,
					accessToken: toText(json.accessToken),
					paymentProfileId: Number(json.paymentProfileId || 0) || null,
					transferContentTemplate: toText(json.transferContentTemplate || '{learnerCode}'),
					paymentInstruction: toText(json.paymentInstruction),
					reconciliationNotice: toText(json.reconciliationNotice),
					supportContact: toText(json.supportContact),
				},
			};
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Failed to load fee collection configuration');
		}
	},

	async feeCollectionPaymentProfiles(ctx: any) {
		if (!(await requireAuthenticatedUser(ctx))) return;
		const tenantId = resolveCurrentTenantId(ctx);
		try {
			const rows = await strapi.db.query('api::payment-profile.payment-profile').findMany({
				where: mergeTenantWhere({
					isActive: true,
					paymentMethod: { $eq: 'bank_transfer' },
				}, tenantId),
				orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { name: 'asc' }],
				select: ['id', 'documentId', 'name', 'code', 'paymentMethod', 'bankCode', 'bankName', 'accountNumber', 'accountHolder', 'isActive', 'isDefault', 'sortOrder'],
			});
			ctx.body = {
				data: (rows || []).map((row: any) => ({
					id: Number(row.id),
					name: toText(row.name),
					code: toText(row.code),
					bankName: toText(row.bankName),
					bankCode: toText(row.bankCode),
					accountNumber: toText(row.accountNumber),
					accountHolder: toText(row.accountHolder),
					isDefault: row.isDefault === true,
				})),
			};
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Failed to load payment profiles');
		}
	},

	async updateFeeCollectionConfig(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser) return;
		const tenantId = resolveCurrentTenantId(ctx);
		const body = ctx.request?.body?.data || ctx.request?.body || {};
		const profileId = body.paymentProfileId === null || body.paymentProfileId === '' || body.paymentProfileId === undefined
			? null
			: Number(body.paymentProfileId);

		try {
			let selectedProfile = null;
			if (profileId !== null) {
				if (!Number.isInteger(profileId) || profileId <= 0) return ctx.badRequest('paymentProfileId is invalid');
				selectedProfile = await strapi.db.query('api::payment-profile.payment-profile').findOne({
					where: mergeTenantWhere({
						id: profileId,
						isActive: true,
						paymentMethod: { $eq: 'bank_transfer' },
					}, tenantId),
				});
				if (!selectedProfile?.id) return ctx.badRequest('Selected payment profile is not active or not valid for this tenant');
				if (!toText(selectedProfile.accountNumber) || !toText(selectedProfile.accountHolder)) {
					return ctx.badRequest('Selected payment profile is missing accountNumber or accountHolder');
				}
				if (!resolveVietQrBankCode(selectedProfile)) {
					return ctx.badRequest('Selected payment profile is missing a valid VietQR bank code');
				}
			}

			const existing = await strapi.db.query('api::tenant-config.tenant-config').findOne({
				where: mergeTenantWhere({ key: { $eq: 'fee_lookup' } }, tenantId),
			});
			const existingJson = existing?.jsonContent && typeof existing.jsonContent === 'object' ? existing.jsonContent : {};
			const audit = Array.isArray(existingJson.audit) ? existingJson.audit : [];
			const previousProfileId = Number(existingJson.paymentProfileId || 0) || null;
			const nextJson = {
				...existingJson,
				enabled: typeof body.enabled === 'boolean'
					? body.enabled
					: existingJson.enabled !== false,
				accessToken: toText(body.accessToken) || null,
				paymentProfileId: profileId,
				transferContentTemplate: toText(body.transferContentTemplate || '{learnerCode}') || '{learnerCode}',
				paymentInstruction: toText(body.paymentInstruction),
				reconciliationNotice: toText(body.reconciliationNotice),
				supportContact: toText(body.supportContact),
				audit: [
					{
						at: new Date().toISOString(),
						by: toText(authUser.username || authUser.email || authUser.id),
						beforePaymentProfileId: previousProfileId,
						afterPaymentProfileId: profileId,
					},
					...audit,
				].slice(0, 50),
			};

			let saved;
			await strapi.db.connection.transaction(async (trx: any) => {
				if (existing?.id) {
					saved = await strapi.db.query('api::tenant-config.tenant-config').update({
						where: { id: existing.id },
						data: { key: 'fee_lookup', jsonContent: nextJson, tenant: tenantId },
						transacting: trx,
					} as any);
				} else {
					saved = await strapi.db.query('api::tenant-config.tenant-config').create({
						data: { key: 'fee_lookup', description: 'Public fee lookup and payment configuration', jsonContent: nextJson, tenant: tenantId },
						transacting: trx,
					} as any);
				}
			});

			ctx.body = {
				data: {
					id: saved?.id || existing?.id || null,
					...nextJson,
				},
			};
		} catch (error: any) {
			return ctx.badRequest(error?.message || 'Failed to update fee collection configuration');
		}
	},
};