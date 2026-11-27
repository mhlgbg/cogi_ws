import { resolveCurrentTenantId } from '../../../utils/tenant-scope';
import {
	assertUserCanAccessSurveyCampaign,
	listMyManagedSurveyCampaigns,
	resolveManagedCampaignIdBySurveyAssignment,
} from '../../survey-campaign-user-assignment/services/survey-campaign-user-assignment';
import {
	getSurveyCampaignDetail,
	importSurveyAssignments,
	resetSurveyCampaignResponses,
	updateSurveyCampaign,
} from '../../survey-campaign/services/survey-campaign';
import {
	createSurveyAssignment,
	deleteSurveyAssignmentsByFilter,
	listSurveyAssignments,
	restoreSurveyAssignment,
	restoreSurveyAssignmentsByFilter,
} from '../../survey-assignment/services/survey-assignment';
import {
	downloadCampaignAllAnswersLatestReportFile,
	exportCampaignAllAnswersReport,
	exportCampaignCourseReport,
	exportCampaignLecturerReport,
	exportCampaignProgressReport,
	generateCampaignAllAnswersReportFile,
	getCampaignAllAnswersLatestReportFile,
	getCampaignCourseReport,
	getCampaignLecturerReport,
	getCampaignSummaryReport,
} from '../../survey-report/services/survey-report';

type AuthUser = {
	id: number;
	username?: string | null;
	email?: string | null;
	blocked?: boolean | null;
};

async function resolveUserFromJwt(ctx: any): Promise<AuthUser | null> {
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

async function requireAuthenticatedUser(ctx: any): Promise<AuthUser | null> {
	let authUser = ctx.state?.user as AuthUser | undefined;

	if (!authUser?.id) {
		authUser = await resolveUserFromJwt(ctx) || undefined;
		if (authUser?.id) {
			ctx.state.user = authUser;
		}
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

function handleError(ctx: any, error: any) {
	const status = Number(error?.status || 500);
	const message = typeof error?.message === 'string' && error.message.trim()
		? error.message.trim()
		: 'Unexpected survey campaign management error';

	if (status === 400) return ctx.badRequest(message);
	if (status === 401) return ctx.unauthorized(message);
	if (status === 403) return ctx.forbidden(message);
	if (status === 404) return ctx.notFound(message);
	if (status === 409) return ctx.conflict(message);

	strapi.log.error('[survey-campaign-management] unexpected error', error);
	return ctx.internalServerError(message);
}

function isSurveyAssignmentWriteFrozen() {
	const flag = String(process.env.SURVEY_ASSIGNMENT_WRITE_FREEZE || '').trim().toLowerCase();
	return flag === '1' || flag === 'true' || flag === 'yes' || flag === 'on';
}

function rejectWhenWriteFrozen(ctx: any, operation: string) {
	if (!isSurveyAssignmentWriteFrozen()) return false;
	ctx.status = 503;
	ctx.body = {
		success: false,
		error: {
			message: `Survey assignment write operation is temporarily frozen: ${operation}`,
			code: 'SURVEY_ASSIGNMENT_WRITE_FROZEN',
		},
	};
	return true;
}

async function requireCampaignScope(ctx: any, userId: number, campaignId: unknown) {
	await assertUserCanAccessSurveyCampaign(userId, campaignId, resolveCurrentTenantId(ctx));
}

function extractPayload(ctx: any): Record<string, unknown> {
	const body = ctx.request?.body;
	if (body?.data && typeof body.data === 'object' && !Array.isArray(body.data)) {
		return body.data as Record<string, unknown>;
	}
	if (body && typeof body === 'object' && !Array.isArray(body)) {
		return body as Record<string, unknown>;
	}
	return {};
}

export default {
	async listMyCampaigns(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			const data = await listMyManagedSurveyCampaigns(
				ctx.request?.query || {},
				resolveCurrentTenantId(ctx),
				authUser.id,
			);
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async getMyCampaignDetail(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.id);
			const data = await getSurveyCampaignDetail(ctx.params?.id, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async updateMyCampaign(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.id);
			const data = await updateSurveyCampaign(ctx.params?.id, ctx.request?.body || {}, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async importMyCampaignAssignments(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;
		if (rejectWhenWriteFrozen(ctx, 'importMyCampaignAssignments')) return;

		try {
			const files = ctx.request?.files || {};
			const uploadFile = Array.isArray(files.file) ? files.file[0] : files.file;
			if (!uploadFile) {
				return ctx.badRequest('file is required');
			}

			const body = ctx.request?.body || {};
			await requireCampaignScope(ctx, authUser.id, body.campaignId);

			const data = await importSurveyAssignments({
				campaignId: body.campaignId,
				contextType: body.contextType,
				file: uploadFile,
				tenantId: resolveCurrentTenantId(ctx),
				userId: authUser.id,
			});

			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async resetMyCampaignResponses(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;
		if (rejectWhenWriteFrozen(ctx, 'resetMyCampaignResponses')) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.id);
			const data = await resetSurveyCampaignResponses(ctx.params?.id, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async listMyCampaignAssignments(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;
		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const data = await listSurveyAssignments({
				...(ctx.request?.query || {}),
				campaignId: ctx.params?.campaignId,
			}, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async createMyCampaignAssignment(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;
		if (rejectWhenWriteFrozen(ctx, 'createMyCampaignAssignment')) return;
		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const payload = extractPayload(ctx);
			const data = await createSurveyAssignment({
				...payload,
				campaignId: ctx.params?.campaignId,
			}, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async deleteMyCampaignAssignmentsByFilter(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;
		if (rejectWhenWriteFrozen(ctx, 'deleteMyCampaignAssignmentsByFilter')) return;
		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const payload = extractPayload(ctx);
			const data = await deleteSurveyAssignmentsByFilter({
				...payload,
				campaignId: ctx.params?.campaignId,
			}, resolveCurrentTenantId(ctx), authUser.id);
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async restoreMyCampaignAssignmentsByFilter(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;
		if (rejectWhenWriteFrozen(ctx, 'restoreMyCampaignAssignmentsByFilter')) return;
		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const payload = extractPayload(ctx);
			const data = await restoreSurveyAssignmentsByFilter({
				...payload,
				campaignId: ctx.params?.campaignId,
			}, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async restoreMyCampaignAssignment(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;
		if (rejectWhenWriteFrozen(ctx, 'restoreMyCampaignAssignment')) return;
		try {
			const campaignId = await resolveManagedCampaignIdBySurveyAssignment(ctx.params?.id, resolveCurrentTenantId(ctx));
			await requireCampaignScope(ctx, authUser.id, campaignId);
			const data = await restoreSurveyAssignment(ctx.params?.id, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async reportSummary(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.id);
			const data = await getCampaignSummaryReport(ctx.params?.id, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async reportLecturers(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.id);
			const data = await getCampaignLecturerReport(ctx.params?.id, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async reportCourses(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.id);
			const data = await getCampaignCourseReport(ctx.params?.id, resolveCurrentTenantId(ctx));
			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async exportLecturer(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const result = await exportCampaignLecturerReport(
				ctx.params?.campaignId,
				ctx.params?.lecturerId,
				resolveCurrentTenantId(ctx),
			);

			ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
			ctx.set('Content-Disposition', `attachment; filename="${result.fileName}"`);
			ctx.body = result.buffer;
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async exportCourse(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const result = await exportCampaignCourseReport(
				ctx.params?.campaignId,
				ctx.params?.courseId,
				resolveCurrentTenantId(ctx),
			);

			ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
			ctx.set('Content-Disposition', `attachment; filename="${result.fileName}"`);
			ctx.body = result.buffer;
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async exportProgress(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const result = await exportCampaignProgressReport(
				ctx.params?.campaignId,
				resolveCurrentTenantId(ctx),
			);

			ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
			ctx.set('Content-Disposition', `attachment; filename="${result.fileName}"`);
			ctx.body = result.buffer;
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async exportAllAnswers(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const result = await exportCampaignAllAnswersReport(
				ctx.params?.campaignId,
				resolveCurrentTenantId(ctx),
			);

			ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
			ctx.set('Content-Disposition', `attachment; filename="${result.fileName}"`);
			ctx.body = result.buffer;
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async generateAllAnswersFile(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const data = await generateCampaignAllAnswersReportFile(
				ctx.params?.campaignId,
				resolveCurrentTenantId(ctx),
				ctx.state?.tenant?.code || ctx.state?.tenantCode,
			);

			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async latestAllAnswersFile(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const data = await getCampaignAllAnswersLatestReportFile(
				ctx.params?.campaignId,
				resolveCurrentTenantId(ctx),
				ctx.state?.tenant?.code || ctx.state?.tenantCode,
			);

			ctx.body = { success: true, data };
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},

	async downloadLatestAllAnswersFile(ctx: any) {
		const authUser = await requireAuthenticatedUser(ctx);
		if (!authUser?.id) return;

		try {
			await requireCampaignScope(ctx, authUser.id, ctx.params?.campaignId);
			const result = await downloadCampaignAllAnswersLatestReportFile(
				ctx.params?.campaignId,
				resolveCurrentTenantId(ctx),
				ctx.state?.tenant?.code || ctx.state?.tenantCode,
			);

			ctx.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
			ctx.set('Content-Disposition', `attachment; filename="${result.fileName}"`);
			ctx.body = result.buffer;
		} catch (error: any) {
			return handleError(ctx, error);
		}
	},
};
