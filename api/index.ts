import { createApiApp } from '../server/app.ts';

// Vercel Serverless Function entrypoint wrapping the single authoritative FINOVITA API app.
// Prevents duplicate backends while eliminating /api/v1/* 404 errors on Vercel production.
const app = createApiApp();

export default app;
