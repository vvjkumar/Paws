import { httpApi } from './http.js';
import { demoApi } from './demo.js';

/* global __DEMO__ */
export const isDemo = typeof __DEMO__ !== 'undefined' && __DEMO__;
export const api = isDemo ? demoApi : httpApi;
