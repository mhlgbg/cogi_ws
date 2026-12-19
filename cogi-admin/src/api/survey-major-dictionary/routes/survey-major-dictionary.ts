const READ_POLICY = {
	name: 'global::has-tenant-permission',
	config: {
		key: 'survey.analysis.dhcd',
	},
};

const MANAGE_POLICY = {
	name: 'global::has-tenant-permission',
	config: {
		keys: ['survey.analysis.dhcd', 'survey.analysis.dhcd.major-dictionary.manage'],
		requireAll: true,
	},
};

export default {
	routes: [
		{
			method: 'GET',
			path: '/survey/dhcd/major-dictionary',
			handler: 'survey-major-dictionary.get',
			config: {
				auth: false,
				policies: [READ_POLICY],
			},
		},
		{
			method: 'PUT',
			path: '/survey/dhcd/major-dictionary',
			handler: 'survey-major-dictionary.update',
			config: {
				auth: false,
				policies: [MANAGE_POLICY],
			},
		},
	],
};
