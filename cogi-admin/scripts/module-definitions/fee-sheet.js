'use strict';

module.exports = {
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
      icon: 'cilNotes',
      showInMenu: true,
    },
    {
      name: 'Payment Management',
      key: 'fee-sheet.payment-tracking',
      order: 4,
      description: 'Track tenant payments and collection details',
      path: '/payment-tracking',
      icon: 'cilMoney',
      showInMenu: true,
    },
    {
      name: 'Fee Collection Configuration',
      key: 'fee-sheet.config',
      order: 5,
      description: 'Configure tenant payment account and public fee lookup transfer content',
      path: '/fee-collection-config',
      icon: 'cilSettings',
      showInMenu: true,
    },
    {
      name: 'Bank Statement Reconciliation',
      key: 'fee-sheet.bank-reconciliation',
      order: 6,
      description: 'Import and reconcile bank statements against learner fees',
      path: '/bank-statement-reconciliation',
      icon: 'cilBank',
      showInMenu: true,
    },
  ],
};