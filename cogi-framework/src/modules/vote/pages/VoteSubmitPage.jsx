import { useNavigate, useParams } from 'react-router-dom'
import { CCard, CCardBody, CCardHeader } from '@coreui/react'
import VoteBallotWorkspace from '../components/VoteBallotWorkspace'

export default function VoteSubmitPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  return (
    <div className='container-fluid py-4'>
      <CCard className='border-0 shadow-sm'>
        <CCardHeader><strong>Thực hiện bình chọn</strong></CCardHeader>
        <CCardBody>
          <VoteBallotWorkspace campaignId={id} onBack={() => navigate('/vote/my-campaigns')} />
        </CCardBody>
      </CCard>
    </div>
  )
}
