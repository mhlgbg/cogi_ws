import { checkAssessmentVersionQuality, checkSessionExamFormQuality } from '../services/assessment-quality';

export default {
  async checkVersion(ctx: any) {
    try {
      return { data: await checkAssessmentVersionQuality(ctx) };
    } catch (error: any) {
      ctx.status = Number(error?.status || 500);
      ctx.body = { success: false, error: { message: error?.message || 'Không thể kiểm tra chất lượng đề' } };
    }
  },

  async checkForm(ctx: any) {
    try {
      return { data: await checkSessionExamFormQuality(ctx) };
    } catch (error: any) {
      ctx.status = Number(error?.status || 500);
      ctx.body = { success: false, error: { message: error?.message || 'Không thể kiểm tra Session Exam Form' } };
    }
  },
};
