// True only in the browser demo (`npm run build:demo`), which has no server behind it.
export const DEMO = import.meta.env.MODE === 'demo'
export const BASE = import.meta.env.BASE_URL
