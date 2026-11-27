export default {
  routes: [
    {
      method: 'GET',
      path: '/learning-management/bootstrap',
      handler: 'learning-management.bootstrap',
      config: {
        auth: false,
        policies: [
          {
            name: 'global::has-tenant-permission',
            config: {
              keys: [
                'learning.learning-object.manage',
                'learning.question.manage',
                'learning.question-stimulus.manage',
                'learning.subject.manage',
                'learning.grade.manage',
                'learning.formula.manage',
              ],
            },
          },
        ],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/learning-objects',
      handler: 'learning-management.listLearningObjects',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/learning-objects/:id',
      handler: 'learning-management.findOneLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects',
      handler: 'learning-management.createLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects/quick-create',
      handler: 'learning-management.quickCreateLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/learning-objects/:id',
      handler: 'learning-management.updateLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'PATCH',
      path: '/learning-management/learning-objects/:id',
      handler: 'learning-management.patchLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects/:id/publish',
      handler: 'learning-management.publishLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects/:id/unpublish',
      handler: 'learning-management.unpublishLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects/:id/archive',
      handler: 'learning-management.archiveLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/learning-objects/:id',
      handler: 'learning-management.deleteLearningObject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/curriculum-trees',
      handler: 'learning-management.listCurriculumTrees',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/curriculum-trees/:treeRef/nodes',
      handler: 'learning-management.listCurriculumNodes',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/curriculum-trees/:treeRef/hierarchy',
      handler: 'learning-management.getCurriculumHierarchy',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/learning-objects/:ref/curriculum-links',
      handler: 'learning-management.listLearningObjectCurriculumLinks',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects/:ref/curriculum-links',
      handler: 'learning-management.attachLearningObjectCurriculumLinks',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/curriculum-links/:ref/archive',
      handler: 'learning-management.archiveLearningObjectCurriculumLink',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/curriculum-nodes/:nodeRef/learning-objects',
      handler: 'learning-management.listLearningObjectsForCurriculumNode',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/subjects',
      handler: 'learning-management.listSubjects',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['exam-campaign.manage', 'learning.subject.manage', 'learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/subjects',
      handler: 'learning-management.createSubject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.subject.manage', 'learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/subjects/:id',
      handler: 'learning-management.updateSubject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.subject.manage', 'learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/subjects/:id',
      handler: 'learning-management.deleteSubject',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.subject.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/grades',
      handler: 'learning-management.listGrades',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.grade.manage', 'learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/grades',
      handler: 'learning-management.createGrade',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.grade.manage', 'learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/grades/:id',
      handler: 'learning-management.updateGrade',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.grade.manage', 'learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/grades/:id',
      handler: 'learning-management.deleteGrade',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.grade.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/knowledge-nodes',
      handler: 'learning-management.listKnowledgeNodes',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/knowledge-nodes',
      handler: 'learning-management.createKnowledgeNode',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/knowledge-nodes/:id',
      handler: 'learning-management.updateKnowledgeNode',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/knowledge-nodes/:id',
      handler: 'learning-management.deleteKnowledgeNode',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/skills',
      handler: 'learning-management.listSkills',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/skills',
      handler: 'learning-management.createSkill',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/skills/:id',
      handler: 'learning-management.updateSkill',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/skills/:id',
      handler: 'learning-management.deleteSkill',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/formulas',
      handler: 'learning-management.listFormulas',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.formula.manage', 'learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/formulas',
      handler: 'learning-management.createFormula',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.formula.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/formulas/:id',
      handler: 'learning-management.updateFormula',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.formula.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/formulas/:id',
      handler: 'learning-management.deleteFormula',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.formula.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/visual-assets',
      handler: 'learning-management.listVisualAssets',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/visual-assets',
      handler: 'learning-management.createVisualAsset',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/learning-objects/:learningObjectId/content-blocks',
      handler: 'learning-management.listContentBlocks',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/content-blocks',
      handler: 'learning-management.createContentBlock',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/content-blocks/:id',
      handler: 'learning-management.updateContentBlock',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/content-blocks/reorder',
      handler: 'learning-management.reorderContentBlocks',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/content-blocks/:id',
      handler: 'learning-management.deleteContentBlock',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/questions',
      handler: 'learning-management.listQuestions',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/question-stimuli',
      handler: 'learning-management.listQuestionStimuli',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question-stimulus.manage', 'learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/question-stimuli/:id',
      handler: 'learning-management.findOneQuestionStimulus',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question-stimulus.manage', 'learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/question-stimuli/:id/usage',
      handler: 'learning-management.getQuestionStimulusUsage',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.question-stimulus.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/question-stimuli',
      handler: 'learning-management.createQuestionStimulus',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question-stimulus.manage', 'learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/question-stimuli/:id',
      handler: 'learning-management.updateQuestionStimulus',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question-stimulus.manage', 'learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/question-stimuli/:id',
      handler: 'learning-management.deleteQuestionStimulus',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question-stimulus.manage', 'learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/questions',
      handler: 'learning-management.createQuestion',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/questions/bulk-delete-imported/preview',
      handler: 'learning-management.previewBulkDeleteImportedQuestions',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/questions/bulk-delete-imported/execute',
      handler: 'learning-management.executeBulkDeleteImportedQuestions',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/questions/bulk-prefix-cleanup/preview',
      handler: 'learning-management.previewBulkPrefixCleanupQuestions',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/questions/bulk-prefix-cleanup/execute',
      handler: 'learning-management.executeBulkPrefixCleanupQuestions',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'GET',
      path: '/learning-management/questions/:id/usage-protection',
      handler: 'learning-management.getQuestionUsageProtection',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'PUT',
      path: '/learning-management/questions/:id',
      handler: 'learning-management.updateQuestion',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'DELETE',
      path: '/learning-management/questions/:id',
      handler: 'learning-management.deleteQuestion',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/question-options',
      handler: 'learning-management.createQuestionOption',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { keys: ['learning.question.manage', 'learning.learning-object.manage'] } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects/:learningObjectId/attach-question',
      handler: 'learning-management.attachQuestion',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    },
    {
      method: 'POST',
      path: '/learning-management/learning-objects/:learningObjectId/detach-question',
      handler: 'learning-management.detachQuestion',
      config: {
        auth: false,
        policies: [{ name: 'global::has-tenant-permission', config: { key: 'learning.learning-object.manage' } }],
      },
    }
  ],
};
