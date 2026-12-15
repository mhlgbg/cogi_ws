export default {
	routes: [
		{
			method: 'GET',
			path: '/fee-sheets',
			handler: 'fee-sheet.find',
			config: {
				auth: false,
			},
		},
		{
			method: 'GET',
			path: '/fee-sheets/form-options',
			handler: 'fee-sheet.formOptions',
			config: {
				auth: false,
			},
		},
		{
			method: 'GET',
			path: '/fee-sheets/:id',
			handler: 'fee-sheet.findOne',
			config: {
				auth: false,
			},
		},
		{
			method: 'POST',
			path: '/fee-sheets',
			handler: 'fee-sheet.create',
			config: {
				auth: false,
			},
		},
		{
			method: 'PUT',
			path: '/fee-sheets/:id',
			handler: 'fee-sheet.update',
			config: {
				auth: false,
			},
		},
		{
			method: 'GET',
			path: '/fee-sheets/import/template',
			handler: 'fee-sheet.downloadImportTemplate',
			config: {
				auth: false,
				policies: [
					{
						name: 'global::has-tenant-permission',
						config: { key: 'fee-sheet.manage' },
					},
				],
			},
		},
		{
			method: 'POST',
			path: '/fee-sheets/import/inspect',
			handler: 'fee-sheet.inspectImport',
			config: {
				auth: false,
				policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.manage' } }],
			},
		},
		{
			method: 'POST',
			path: '/fee-sheets/import/preview',
			handler: 'fee-sheet.previewImport',
			config: {
				auth: false,
				policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.manage' } }],
			},
		},
		{
			method: 'POST',
			path: '/fee-sheets/import/confirm',
			handler: 'fee-sheet.confirmImport',
			config: {
				auth: false,
				policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.manage' } }],
			},
		},
		{
			method: 'POST',
			path: '/fee-sheets/:id/import/preview',
			handler: 'fee-sheet.previewImport',
			config: {
				auth: false,
				policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.manage' } }],
			},
		},
		{
			method: 'POST',
			path: '/fee-sheets/:id/import/confirm',
			handler: 'fee-sheet.confirmImport',
			config: {
				auth: false,
				policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.manage' } }],
			},
		},
	],
};