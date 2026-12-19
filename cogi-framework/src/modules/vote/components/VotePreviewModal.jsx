import { CButton, CModal, CModalBody, CModalFooter, CModalHeader, CModalTitle } from '@coreui/react'
import VoteBallotWorkspace from './VoteBallotWorkspace'

export default function VotePreviewModal({ visible, campaignId, onClose }) {
  return (
    <CModal
      visible={visible}
      size='xl'
      fullscreen='md-down'
      scrollable
      backdrop='static'
      onClose={onClose}
    >
      <CModalHeader>
        <CModalTitle>Xem trước bình chọn</CModalTitle>
      </CModalHeader>
      <CModalBody>
        {visible ? (
          <VoteBallotWorkspace
            key={`${campaignId}-${visible ? 'open' : 'closed'}`}
            campaignId={campaignId}
            preview
            onBack={onClose}
          />
        ) : null}
      </CModalBody>
      <CModalFooter>
        <CButton color='secondary' variant='outline' onClick={onClose}>Đóng</CButton>
      </CModalFooter>
    </CModal>
  )
}
