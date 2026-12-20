import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth, getAdminAuth } from '../lib/firebase-admin.ts';
import { db, classifyDbError } from '../db/index.ts';
import { categories, userPreferences, users } from '../db/schema.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUserId?: number;
}

const DEFAULT_CATEGORIES = [
  { name: 'Food', nameTa: 'உணவு', type: 'expense', color: '#F59E0B' },
  { name: 'Transport', nameTa: 'போக்குவரத்து', type: 'expense', color: '#3B82F6' },
  { name: 'Shopping', nameTa: 'ஷாப்பிங்', type: 'expense', color: '#EC4899' },
  { name: 'Rent', nameTa: 'வாடகை', type: 'expense', color: '#8B5CF6' },
  { name: 'Electricity', nameTa: 'மின்சாரம்', type: 'expense', color: '#F97316' },
  { name: 'Water', nameTa: 'தண்ணீர்', type: 'expense', color: '#06B6D4' },
  { name: 'Internet', nameTa: 'இணையம்', type: 'expense', color: '#6366F1' },
  { name: 'Medical', nameTa: 'மருத்துவம்', type: 'expense', color: '#EF4444' },
  { name: 'Education', nameTa: 'கல்வி', type: 'expense', color: '#14B8A6' },
  { name: 'Travel', nameTa: 'பயணம்', type: 'expense', color: '#0EA5E9' },
  { name: 'Entertainment', nameTa: 'பொழுதுபோக்கு', type: 'expense', color: '#A855F7' },
  { name: 'Business', nameTa: 'வணிகம்', type: 'expense', color: '#10B981' },
  { name: 'Salary', nameTa: 'சம்பளம்', type: 'expense', color: '#64748B' },
  { name: 'Household', nameTa: 'வீட்டுச் செலவு', type: 'expense', color: '#84CC16' },
  { name: 'Other', nameTa: 'மற்றவை', type: 'expense', color: '#94A3B8' },
];

export async function ensureDbUser(decoded: DecodedIdToken): Promise<number> {
  const uid = decoded.uid;
  const email = decoded.email ?? '';
  const displayName = decoded.name ?? null;
  const photoUrl = decoded.picture ?? null;

  const [upserted] = await db
    .insert(users)
    .values({ uid, email, displayName, photoUrl })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email,
        displayName,
        photoUrl,
        updatedAt: new Date(),
      },
    })
    .returning({ id: users.id });

  const userId = upserted.id;

  // Ensure preferences exist
  await db
    .insert(userPreferences)
    .values({ userId })
    .onConflictDoNothing({ target: userPreferences.userId });

  // Seed default categories once if user has none
  const existingCats = await db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.userId, userId))
    .limit(1);

  if (existingCats.length === 0) {
    await db.insert(categories).values(
      DEFAULT_CATEGORIES.map((c) => ({
        userId,
        name: c.name,
        nameTa: c.nameTa,
        type: c.type,
        color: c.color,
        isDefault: true,
      }))
    );
  }

  return userId;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Empty authentication token' },
    });
    return;
  }

  const verifier = adminAuth || getAdminAuth();
  if (!verifier) {
    res.status(503).json({
      success: false,
      error: {
        code: 'AUTH_NOT_CONFIGURED',
        message: 'Authentication service is not configured on this deployment.',
      },
    });
    return;
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await verifier.verifyIdToken(token);
  } catch (error) {
    console.error('Auth verification error:', (error as { code?: string })?.code || 'invalid_token');
    res.status(401).json({
      success: false,
      error: { code: 'INVALID_TOKEN', message: 'Invalid or expired session token' },
    });
    return;
  }

  try {
    req.user = decoded;
    req.dbUserId = await ensureDbUser(decoded);
    next();
  } catch (error) {
    const classified = classifyDbError(error);
    console.error(`Auth DB sync error [${classified.errorCode}]:`, classified.message);
    res.status(classified.httpStatus).json({
      success: false,
      error: {
        code: classified.errorCode,
        message: `${classified.message} Your changes have not been confirmed as saved.`,
        hint: classified.hint,
        requestId: res.locals?.requestId ?? null,
      },
    });
  }
};
