const CAMPAIGN_MANAGEMENT_POLICY = {
	name: 'global::has-tenant-permission',
	config: {
		key: 'survey.campaign.management',
	},
};

export default {
	routes: [
		{ method: 'GET', path: '/survey/my-campaigns', handler: 'survey-campaign-management.listMyCampaigns', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:id', handler: 'survey-campaign-management.getMyCampaignDetail', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'PUT', path: '/survey/my-campaigns/:id', handler: 'survey-campaign-management.updateMyCampaign', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'POST', path: '/survey/my-campaigns/import-assignments', handler: 'survey-campaign-management.importMyCampaignAssignments', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'POST', path: '/survey/my-campaigns/:id/reset-responses', handler: 'survey-campaign-management.resetMyCampaignResponses', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:campaignId/assignments', handler: 'survey-campaign-management.listMyCampaignAssignments', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'POST', path: '/survey/my-campaigns/:campaignId/assignments', handler: 'survey-campaign-management.createMyCampaignAssignment', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'POST', path: '/survey/my-campaigns/:campaignId/assignments/delete-filtered', handler: 'survey-campaign-management.deleteMyCampaignAssignmentsByFilter', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'POST', path: '/survey/my-campaigns/:campaignId/assignments/restore-filtered', handler: 'survey-campaign-management.restoreMyCampaignAssignmentsByFilter', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'POST', path: '/survey/my-campaigns/assignments/:id/restore', handler: 'survey-campaign-management.restoreMyCampaignAssignment', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:id/reports/summary', handler: 'survey-campaign-management.reportSummary', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:id/reports/lecturers', handler: 'survey-campaign-management.reportLecturers', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:id/reports/courses', handler: 'survey-campaign-management.reportCourses', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:campaignId/reports/lecturer/:lecturerId/export', handler: 'survey-campaign-management.exportLecturer', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:campaignId/reports/course/:courseId/export', handler: 'survey-campaign-management.exportCourse', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:campaignId/reports/progress/export', handler: 'survey-campaign-management.exportProgress', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:campaignId/reports/answers/export', handler: 'survey-campaign-management.exportAllAnswers', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'POST', path: '/survey/my-campaigns/:campaignId/reports/answers/file/generate', handler: 'survey-campaign-management.generateAllAnswersFile', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:campaignId/reports/answers/file/latest', handler: 'survey-campaign-management.latestAllAnswersFile', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } },
		{ method: 'GET', path: '/survey/my-campaigns/:campaignId/reports/answers/file/download', handler: 'survey-campaign-management.downloadLatestAllAnswersFile', config: { auth: false, policies: [CAMPAIGN_MANAGEMENT_POLICY] } }
	],
};
