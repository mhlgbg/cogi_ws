const POLICY = {
  name: 'global::has-tenant-permission',
  config: { key: 'fee-sheet.bank-reconciliation' },
};

export default {
  routes: [
    { method: 'POST', path: '/bank-reconciliation/preview', handler: 'bank-statement-reconciliation.preview', config: { auth: false, policies: [POLICY] } },
    { method: 'POST', path: '/bank-reconciliation/save', handler: 'bank-statement-reconciliation.save', config: { auth: false, policies: [POLICY] } },
    { method: 'GET', path: '/bank-reconciliation/pending', handler: 'bank-statement-reconciliation.pending', config: { auth: false, policies: [POLICY] } },
    { method: 'GET', path: '/bank-reconciliation/batches', handler: 'bank-statement-reconciliation.batches', config: { auth: false, policies: [POLICY] } },
    { method: 'GET', path: '/bank-reconciliation/batches/:id', handler: 'bank-statement-reconciliation.batchDetail', config: { auth: false, policies: [POLICY] } },
    { method: 'GET', path: '/bank-reconciliation/batches/:id/download', handler: 'bank-statement-reconciliation.downloadBatchFile', config: { auth: false, policies: [POLICY] } },
    { method: 'PUT', path: '/bank-reconciliation/selection', handler: 'bank-statement-reconciliation.selection', config: { auth: false, policies: [POLICY] } },
    { method: 'POST', path: '/bank-reconciliation/confirm', handler: 'bank-statement-reconciliation.confirm', config: { auth: false, policies: [POLICY] } },
    { method: 'POST', path: '/bank-reconciliation/transactions/:id/not-fee', handler: 'bank-statement-reconciliation.markNotFee', config: { auth: false, policies: [POLICY] } },
    { method: 'POST', path: '/bank-reconciliation/transactions/:id/link-payment', handler: 'bank-statement-reconciliation.linkPayment', config: { auth: false, policies: [POLICY] } },
    { method: 'POST', path: '/bank-reconciliation/transactions/:id/process-manual', handler: 'bank-statement-reconciliation.processManual', config: { auth: false, policies: [POLICY] } },
    { method: 'POST', path: '/bank-reconciliation/transactions/:id/recheck', handler: 'bank-statement-reconciliation.recheck', config: { auth: false, policies: [POLICY] } },
    { method: 'POST', path: '/bank-reconciliation/transactions/:id/restore', handler: 'bank-statement-reconciliation.restore', config: { auth: false, policies: [POLICY] } },
  ],
};
