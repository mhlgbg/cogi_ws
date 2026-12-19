const voteFeatures = {
  group: {
    name: 'Bình chọn',
    code: 'vote',
    order: 13,
    icon: 'cilCheckCircle',
  },
  features: [
    {
      name: 'Quản lý bình chọn',
      key: 'vote.campaign.manage',
      order: 1,
      description: 'Tạo và quản trị chiến dịch bình chọn',
      path: '/vote/campaigns',
      showInMenu: true,
    },
    {
      name: 'Bình chọn dành cho tôi',
      key: 'vote.participate',
      order: 2,
      description: 'Tham gia chiến dịch bình chọn đủ điều kiện',
      path: '/vote/my-campaigns',
      showInMenu: true,
    },
  ],
}

export default voteFeatures
