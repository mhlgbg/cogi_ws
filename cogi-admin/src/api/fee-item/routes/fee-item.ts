export default {
	routes: [
		{
			method: 'GET',
			path: '/fee-items/listing',
			handler: 'fee-item.listing',
			config: {
				auth: false,
			},
		},
		{
			method: 'POST',
			path: '/fee-sheets/:id/fee-items',
			handler: 'fee-item.createForFeeSheet',
			config: { auth: false },
		},
		{
			method: 'PUT',
			path: '/fee-sheets/:id/fee-items/:feeItemId',
			handler: 'fee-item.updateForFeeSheet',
			config: { auth: false },
		},
		{
			method: 'DELETE',
			path: '/fee-sheets/:id/fee-items/:feeItemId',
			handler: 'fee-item.deleteForFeeSheet',
			config: { auth: false },
		},
	],
};