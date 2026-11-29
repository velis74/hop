import { nextTick, watch } from 'vue';
import { createRouter, createWebHistory, type RouteRecordRaw, START_LOCATION } from 'vue-router';

import { pageTitle } from '../composables/page-title';
import i18n from '../i18n';

declare module 'vue-router' {
  interface RouteMeta {
    /** Message key of the page title, shown in the document title. */
    titleKey?: string;
    /** The page sets its title with `usePageTitle`, e.g. from the journey it shows. */
    dynamicTitle?: boolean;
  }
}

const routes: RouteRecordRaw[] = [
  {
    // The start page keeps the search while its list gives way to the details of a ride or a journey.
    path: '/',
    component: () => import('../pages/home-page.vue'),
    children: [
      { path: '', name: 'home', component: { render: () => null }, meta: { titleKey: 'pages.home.title' } },
      {
        path: 'ride/:tripId',
        name: 'ride',
        component: () => import('../pages/ride-page.vue'),
        meta: { titleKey: 'pages.ride.title' },
      },
      {
        path: 'journey',
        name: 'journey',
        component: () => import('../pages/journey-page.vue'),
        meta: { titleKey: 'pages.journey.title' },
      },
    ],
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('../pages/login-page.vue'),
    meta: { titleKey: 'pages.login.title' },
  },
  {
    path: '/signup',
    name: 'signup',
    component: () => import('../pages/signup-page.vue'),
    meta: { titleKey: 'pages.signup.title' },
  },
  {
    path: '/routes',
    name: 'routes',
    component: () => import('../pages/routes-page.vue'),
    meta: { titleKey: 'pages.routes.title' },
  },
  {
    path: '/journeys',
    name: 'journeys',
    component: () => import('../pages/my-journeys-page.vue'),
    meta: { titleKey: 'myJourneys.title' },
  },
  {
    path: '/journeys/:journeyId',
    name: 'myJourney',
    component: () => import('../pages/my-journey-page.vue'),
    meta: { dynamicTitle: true },
  },
  {
    path: '/journeys/:journeyId/report',
    name: 'journeyReport',
    component: () => import('../pages/journey-report-page.vue'),
    meta: { dynamicTitle: true },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('../pages/settings-page.vue'),
    meta: { titleKey: 'pages.settings.title' },
  },
  {
    path: '/about',
    name: 'about',
    component: () => import('../pages/about-page.vue'),
    meta: { titleKey: 'pages.about.title' },
  },
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

function applyDocumentTitle(): void {
  const app = i18n.global.t('app.title');
  const { titleKey, dynamicTitle } = router.currentRoute.value.meta;
  const title = dynamicTitle ? pageTitle.value : titleKey ? i18n.global.t(titleKey) : null;
  document.title = title ? `${title} – ${app}` : app;
}

router.afterEach((to, from, failure) => {
  if (failure) return;
  void nextTick(() => {
    applyDocumentTitle();
    // A page change moves focus to the main region, so screen readers announce the new page. Within a page that
    // shows several views (the start page), the page moves focus to the heading of the view.
    if (from !== START_LOCATION && to.matched[0] !== from.matched[0]) document.getElementById('main-content')?.focus();
  });
});

watch([() => i18n.global.locale.value, pageTitle], applyDocumentTitle);

export default router;
