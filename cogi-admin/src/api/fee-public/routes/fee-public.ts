export default {
  routes: [
    {
      method: 'GET',
      path: '/fee-public/config',
      handler: 'fee-public.config',
      config: { auth: false },
    },
    {
      method: 'GET',
      path: '/fee-public/classes/:classCode',
      handler: 'fee-public.listLearners',
      config: { auth: false },
    },
    {
      method: 'GET',
      path: '/fee-public/classes/:classCode/learners/:learnerCode',
      handler: 'fee-public.detail',
      config: { auth: false },
    },
  ],
};
