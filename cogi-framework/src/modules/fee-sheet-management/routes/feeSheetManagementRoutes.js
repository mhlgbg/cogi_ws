import FeeSheetListPage from '../pages/FeeSheetListPage'
import FeeSheetDetailPage from '../pages/FeeSheetDetailPage'
import FeeItemManagementPage from '../pages/FeeItemManagementPage'
import PaymentTrackingPage from '../pages/PaymentTrackingPage'
import PaymentTrackingDetailPage from '../pages/PaymentTrackingDetailPage'
import FeeCollectionConfigPage from '../pages/FeeCollectionConfigPage'
import BankStatementReconciliationPage from '../pages/BankStatementReconciliationPage'

const feeSheetManagementRoutes = [
  {
    path: '/fee-sheets',
    title: 'Phiếu thu',
    featureKey: 'fee-sheet.manage',
    component: FeeSheetListPage,
  },
  {
    path: '/fee-sheets/:id',
    title: 'Chi tiết phiếu thu',
    featureKey: 'fee-sheet.manage',
    component: FeeSheetDetailPage,
  },
  {
    path: '/fee-items',
    title: 'Khoản phí',
    featureKey: 'fee-sheet.manage',
    component: FeeItemManagementPage,
  },
  {
    path: '/payment-tracking',
    title: 'Quản lý thu tiền',
    featureKey: 'fee-sheet.payment-tracking',
    component: PaymentTrackingPage,
  },
  {
    path: '/payment-tracking/:id',
    title: 'Chi tiết thanh toán',
    featureKey: 'fee-sheet.payment-tracking',
    component: PaymentTrackingDetailPage,
  },
  {
    path: '/fee-collection-config',
    title: 'Cấu hình khoản thu',
    featureKey: 'fee-sheet.config',
    component: FeeCollectionConfigPage,
  },
  {
    path: '/bank-statement-reconciliation',
    title: 'Đối soát ngân hàng',
    featureKey: 'fee-sheet.bank-reconciliation',
    component: BankStatementReconciliationPage,
  },
]

export default feeSheetManagementRoutes