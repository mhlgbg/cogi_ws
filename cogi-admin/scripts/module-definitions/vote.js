'use strict';

module.exports = {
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
      description: 'Tạo và quản trị chiến dịch bình chọn trong phạm vi tenant',
      path: '/vote/campaigns',
      icon: 'cilCheckCircle',
      showInMenu: true,
      upload: {
        enabled: true,
        moduleKey: 'vote-option',
        entityType: 'vote-option',
        featureKey: 'vote.campaign.manage',
      },
    },
    {
      name: 'Tham gia bình chọn',
      key: 'vote.participate',
      order: 2,
      description: 'Tham gia các chiến dịch bình chọn đủ điều kiện',
      path: '/vote/campaigns',
      icon: 'cilPeople',
      showInMenu: false,
      autoGrant: true,
    },
  ],
};
