import fs from 'fs';
import path from 'path';
import { initializeApp, getApps, getApp, cert, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

function resolveFirebaseProjectId(): string | undefined {
  const fromEnv =
    process.env['FIREBASE_PROJECT_ID']?.trim() ||
    process.env['VITE_FIREBASE_PROJECT_ID']?.trim() ||
    process.env['GCLOUD_PROJECT']?.trim() ||
    process.env['GOOGLE_CLOUD_PROJECT']?.trim();
  if (fromEnv) return fromEnv;

  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '../firebase-applet-config.json'),
  ];

  for (const cfgPath of candidatePaths) {
    try {
      if (fs.existsSync(cfgPath)) {
        const raw = fs.readFileSync(cfgPath, 'utf8');
        const parsed = JSON.parse(raw) as { projectId?: string };
        if (parsed?.projectId) {
          return parsed.projectId;
        }
      }
    } catch {
      // Ignore unreadable optional local config file and try next source
    }
  }
  return undefined;
}

function initFirebaseAdminApp(): App | null {
  if (getApps().length > 0) {
    return getApp();
  }

  // Prefer explicit service account JSON when deployed to external hosts (e.g. Vercel)
  const rawSa = process.env['FIREBASE_SERVICE_ACCOUNT']?.trim();
  if (rawSa) {
    try {
      const parsed = JSON.parse(rawSa);
      return initializeApp({
        credential: cert(parsed),
        projectId: parsed.project_id || resolveFirebaseProjectId(),
      });
    } catch (err) {
      console.error('FIREBASE_SERVICE_ACCOUNT JSON could not be parsed; falling back to projectId.');
    }
  }

  const projectId = resolveFirebaseProjectId();
  if (projectId) {
    return initializeApp({ projectId });
  }

  console.warn('Firebase Admin projectId not found. Set FIREBASE_PROJECT_ID or FIREBASE_SERVICE_ACCOUNT.');
  return null;
}

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(initFirebaseAdminApp());
}

export function getAdminAuth(): Auth | null {
  const app = initFirebaseAdminApp();
  return app ? getAuth(app) : null;
}

// Lazy getter-friendly export kept compatible with existing imports
const _initialApp = initFirebaseAdminApp();
export const adminAuth: Auth | null = _initialApp ? getAuth(_initialApp) : null;
