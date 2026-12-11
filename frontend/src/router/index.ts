import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import AttributionView from '@/views/AttributionView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    {
      // 浏览器资源时序中的长任务归因复核（本任务新增的专属页面）。
      path: '/attribution',
      name: 'attribution',
      component: AttributionView,
      // 兼容可能的直接访问路径。
      alias: [
        '/long-task-attribution',
        '/timing-attribution',
        '/tti-attribution',
        '/attribution-review',
        '/long-task',
        '/longtasks',
        '/tti/attribution',
        '/event/attribution',
      ],
    },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
