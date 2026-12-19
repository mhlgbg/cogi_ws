import CampaignListPage from '../pages/CampaignListPage'
import CampaignFormPage from '../pages/CampaignFormPage'
import CampaignDetailPage from '../pages/CampaignDetailPage'
import VoteSubmitPage from '../pages/VoteSubmitPage'
import ParticipantCampaignListPage from '../pages/ParticipantCampaignListPage'

const voteRoutes = [
  { path: '/vote/campaigns', title: 'Chiến dịch bình chọn', featureKey: 'vote.campaign.manage', component: CampaignListPage },
  { path: '/vote/my-campaigns', title: 'Bình chọn dành cho tôi', component: ParticipantCampaignListPage },
  { path: '/vote/campaigns/create', title: 'Tạo chiến dịch bình chọn', featureKey: 'vote.campaign.manage', component: CampaignFormPage },
  { path: '/vote/campaigns/:id', title: 'Chi tiết chiến dịch bình chọn', featureKey: 'vote.campaign.manage', component: CampaignDetailPage },
  { path: '/vote/campaigns/:id/submit', title: 'Thực hiện bình chọn', component: VoteSubmitPage },
]

export default voteRoutes
