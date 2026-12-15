const feeSheetManagementFeatures = {
  group: {
    name: 'Fee Sheet',
    code: 'fee-sheet',
    order: 15,
    icon: 'cilNotes',
  },
  features: [
    {
      name: 'FeeSheet Management',
      key: 'fee-sheet.manage',
      order: 1,
      description: 'Manage tenant fee sheets',
      path: '/fee-sheets',
      showInMenu: true,
    },
    {
      name: 'Fee Items',
      key: 'fee-sheet.manage',
      order: 3,
      description: 'Browse tenant fee items by fee sheet',
      path: '/fee-items',
      showInMenu: true,
    },
    {
      name: 'Payment Management',
      key: 'fee-sheet.payment-tracking',
      order: 4,
      description: 'Track tenant payments and collection details',
      path: '/payment-tracking',
      showInMenu: true,
    },
    {
      name: 'Fee Collection Configuration',
      key: 'fee-sheet.config',
      order: 5,
      description: 'Configure tenant payment account and public fee lookup transfer content',
      path: '/fee-collection-config',
      showInMenu: true,
    },
    {
      name: 'Bank Statement Reconciliation',
      key: 'fee-sheet.bank-reconciliation',
      order: 6,
      description: 'Import and reconcile bank statements against learner fees',
      path: '/bank-statement-reconciliation',
      showInMenu: true,
    },
  ],
}

export default feeSheetManagementFeatures