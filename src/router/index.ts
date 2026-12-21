import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'bookshelf',
      component: () => import('../views/BookshelfView.vue'),
    },
    {
      path: '/novel/:id',
      name: 'writer',
      component: () => import('../views/WriterView.vue'),
    },
    {
      path: '/novel/:id/outline',
      name: 'outline',
      component: () => import('../views/OutlineView.vue'),
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
})
