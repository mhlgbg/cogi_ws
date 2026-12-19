const surveyAnalysisFeatures = {
  group: {
    name: 'Survey',
    code: 'survey',
    order: 12,
    icon: 'cilDescription',
  },
  features: [
    {
      name: 'Phân tích khảo sát ĐH Công Đoàn',
      key: 'survey.analysis.dhcd',
      order: 4,
      description: 'Phân tích tiến độ khảo sát từ file Excel cho tenant ĐH Công Đoàn',
      path: '/survey-analysis/dhcd',
      showInMenu: true,
    },
    {
      name: 'Quản lý từ điển ngành khảo sát ĐH Công Đoàn',
      key: 'survey.analysis.dhcd.major-dictionary.manage',
      order: 5,
      description: 'Quản lý từ điển mã ngành cho phân tích khảo sát DHCD trong tenant',
      path: '/survey-analysis/dhcd',
      showInMenu: false,
    },
  ],
}

export default surveyAnalysisFeatures
