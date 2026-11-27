const ASSIGNMENT_MANAGE_POLICY = {
	name: 'global::has-tenant-permission',
	config: {
		keys: ['survey.campaign.manage'],
	},
};

export default {
	routes: [
		{ method: 'GET', path: '/survey/campaign-user-assignments', handler: 'survey-campaign-user-assignment.list', config: { auth: false, policies: [ASSIGNMENT_MANAGE_POLICY] } },
		{ method: 'GET', path: '/survey/campaign-user-assignments/assignable-users', handler: 'survey-campaign-user-assignment.listAssignableUsers', config: { auth: false, policies: [ASSIGNMENT_MANAGE_POLICY] } },
		{ method: 'GET', path: '/survey/campaign-user-assignments/:id', handler: 'survey-campaign-user-assignment.getDetail', config: { auth: false, policies: [ASSIGNMENT_MANAGE_POLICY] } },
		{ method: 'POST', path: '/survey/campaign-user-assignments', handler: 'survey-campaign-user-assignment.create', config: { auth: false, policies: [ASSIGNMENT_MANAGE_POLICY] } },
		{ method: 'PUT', path: '/survey/campaign-user-assignments/:id', handler: 'survey-campaign-user-assignment.update', config: { auth: false, policies: [ASSIGNMENT_MANAGE_POLICY] } },
		{ method: 'POST', path: '/survey/campaign-user-assignments/:id/activate', handler: 'survey-campaign-user-assignment.activate', config: { auth: false, policies: [ASSIGNMENT_MANAGE_POLICY] } },
		{ method: 'POST', path: '/survey/campaign-user-assignments/:id/deactivate', handler: 'survey-campaign-user-assignment.deactivate', config: { auth: false, policies: [ASSIGNMENT_MANAGE_POLICY] } },
	],
};
