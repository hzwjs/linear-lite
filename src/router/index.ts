import { createRouter, createWebHistory } from 'vue-router'
import type { Pinia } from 'pinia'
import { useAuthStore } from '../store/authStore'
import { tryRecoverDynamicImport } from '../utils/dynamicImportRecovery'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      redirect: '/tasks'
    },
    {
      path: '/tasks',
      name: 'global-tasks',
      component: () => import('../views/BoardView.vue')
    },
    {
      path: '/documents/:documentId?',
      name: 'global-documents',
      component: () => import('../views/DocumentsView.vue')
    },
    {
      path: '/projects',
      name: 'projects',
      component: () => import('../views/ProjectsView.vue')
    },
    {
      path: '/personal/tasks/:taskId?',
      name: 'personal-tasks',
      component: () => import('../views/BoardView.vue')
    },
    {
      path: '/personal/documents/:documentId?',
      name: 'personal-documents',
      component: () => import('../views/DocumentsView.vue')
    },
    {
      path: '/projects/:projectId/tasks',
      name: 'project-tasks',
      component: () => import('../views/BoardView.vue')
    },
    {
      path: '/projects/:projectId/tasks/:taskId',
      name: 'task-detail',
      component: () => import('../views/BoardView.vue')
    },
    {
      path: '/projects/:projectId/documents',
      name: 'project-documents',
      component: () => import('../views/DocumentsView.vue')
    },
    {
      path: '/projects/:projectId/documents/html/new',
      name: 'html-document-create',
      component: () => import('../views/HtmlDocumentView.vue'),
      meta: { standalone: true }
    },
    {
      path: '/projects/:projectId/documents/:documentId/html',
      name: 'html-document-read',
      component: () => import('../views/HtmlDocumentView.vue'),
      meta: { standalone: true }
    },
    {
      path: '/projects/:projectId/documents/:documentId',
      name: 'project-document-detail',
      component: () => import('../views/DocumentsView.vue')
    },
    {
      path: '/projects/:projectId/settings',
      name: 'project-settings',
      component: () => import('../views/ProjectSettingsView.vue')
    },
    {
      path: '/tasks/:taskId',
      name: 'task-detail-legacy',
      component: () => import('../views/BoardView.vue')
    },
    {
      path: '/analytics',
      name: 'analytics',
      component: () => import('../views/AnalyticsView.vue')
    },
    {
      path: '/settings/agent-connections',
      name: 'agent-connections',
      component: () => import('../views/AgentSetupView.vue'),
      meta: { standalone: true }
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('../views/LoginView.vue')
    }
  ]
})

export function setupRouterGuards(pinia: Pinia) {
  router.beforeEach((to) => {
    const authStore = useAuthStore(pinia)
    const loggedIn = authStore.isLoggedIn
    if (to.name === 'login') {
      if (loggedIn) return { path: '/' }
      return true
    }
    if (!loggedIn) {
      return { path: '/login', query: { redirect: to.fullPath } }
    }
    return true
  })

  router.onError((error) => {
    if (tryRecoverDynamicImport(error)) return
    console.error('Router navigation error:', error)
  })
}

export default router
