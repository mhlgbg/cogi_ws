export function campaignStatusLabel(status) {
  return { OPEN: 'Đang mở', CLOSED: 'Đã đóng', DRAFT: 'Bản nháp' }[String(status || '').toUpperCase()] || 'Không xác định'
}

export function voteTypeLabel(type) {
  return { SINGLE: 'Chọn một', MULTIPLE: 'Chọn nhiều', RANKED: 'Xếp hạng' }[String(type || '').toUpperCase()] || String(type || '')
}

export function ballotStatusLabel(status) {
  return { ACTIVE: 'Hợp lệ', INVALIDATED: 'Đã hủy phiếu' }[String(status || '').toUpperCase()] || 'Không xác định'
}

export function ballotStatusColor(status) {
  return String(status || '').toUpperCase() === 'ACTIVE' ? 'success' : String(status || '').toUpperCase() === 'INVALIDATED' ? 'secondary' : 'warning'
}

export function retryGrantStatusLabel(status) {
  return { GRANTED: 'Đã cho phép bình chọn lại', CONSUMED: 'Quyền đã sử dụng', REVOKED: 'Đã thu hồi quyền bình chọn lại' }[String(status || '').toUpperCase()] || 'Không xác định'
}
