const PAYMENT_TRACKING_POLICY = {
	name: 'global::has-tenant-permission',
	config: { key: 'fee-sheet.payment-tracking' },
};

export default {
	routes: [
		{
			method: 'GET',
			path: '/payments/tracking',
			handler: 'payment.tracking',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'GET',
			path: '/payments/tracking/:id',
			handler: 'payment.trackingDetail',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'GET',
			path: '/payments/learners/:learnerId/debt',
			handler: 'payment.learnerDebt',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'POST',
			path: '/payments/manual',
			handler: 'payment.createManual',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'POST',
			path: '/payments/:id/allocations',
			handler: 'payment.allocate',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'POST',
			path: '/payments/:id/allocations/:allocationId/reverse',
			handler: 'payment.reverseAllocation',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'POST',
			path: '/payments/:id/cancel',
			handler: 'payment.cancel',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'PUT',
			path: '/payments/:id/information',
			handler: 'payment.updateInformation',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'GET',
			path: '/payments/received-payment-profiles',
			handler: 'payment.receivedPaymentProfiles',
			config: { auth: false, policies: [PAYMENT_TRACKING_POLICY] },
		},
		{
			method: 'GET',
			path: '/fee-collection/config',
			handler: 'payment.feeCollectionConfig',
			config: { auth: false, policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.config' } }] },
		},
		{
			method: 'PUT',
			path: '/fee-collection/config',
			handler: 'payment.updateFeeCollectionConfig',
			config: { auth: false, policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.config' } }] },
		},
		{
			method: 'GET',
			path: '/fee-collection/payment-profiles',
			handler: 'payment.feeCollectionPaymentProfiles',
			config: { auth: false, policies: [{ name: 'global::has-tenant-permission', config: { key: 'fee-sheet.config' } }] },
		},
	],
};