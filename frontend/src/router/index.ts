import { fileURLToPath, URL } from 'node:url'
import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import HandoverView from '@/views/HandoverView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    {
      path: '/handover',
      name: 'handover',
      component: HandoverView,
      alias: ['/shift-handover', '/inventory-handover', '/jieban', '/pan-dian-jieban'],
    },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
