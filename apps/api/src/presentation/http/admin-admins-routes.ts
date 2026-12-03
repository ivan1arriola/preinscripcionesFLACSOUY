import { Router } from 'express';
import { z } from 'zod';
import {
  createRequireAdminSession,
  getAllowedAdminEmails,
  type AdminEmailAuthorizer,
  type AdminSessionStore,
  type RequestWithAdminSession,
} from '../../application/admin-session.js';
import { isValidEmail } from '../../domain/email-validation.js';
import type {
  AdminAllowedEmailRecord,
  AdminAllowedEmailRepository,
} from '../../ports/admin-allowed-email-repository.js';

export type AdminNonRemovableReason = 'env_protected' | 'self';

export interface AdminAllowedEntry {
  email: string;
  source: 'env' | 'database' | 'both';
  removable: boolean;
  nonRemovableReason: AdminNonRemovableReason | null;
  isCurrentUser: boolean;
  addedBy: string | null;
  addedAt: string | null;
}

const AddAdminSchema = z.object({
  email: z.string().trim().min(1).max(255),
});

/** Gestión de administradores autorizados desde el panel (`GET`, `POST`, `DELETE`). */
export function createAdminAdminsRoutes(
  sessionStore: AdminSessionStore,
  repository: AdminAllowedEmailRepository,
  options?: { isEmailAllowed?: AdminEmailAuthorizer },
): Router {
  const router = Router();
  router.use(createRequireAdminSession(sessionStore, options));

  router.get('/', async (req: RequestWithAdminSession, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const currentEmail = (req.adminUser?.email ?? '').trim().toLowerCase();
    const envEmails = new Set(getAllowedAdminEmails());
    const dbRecords = await repository.list();

    const dbByEmail = new Map<string, AdminAllowedEmailRecord>();
    for (const record of dbRecords) {
      const email = record.email.trim().toLowerCase();
      if (email && !dbByEmail.has(email)) {
        dbByEmail.set(email, record);
      }
    }

    const admins: AdminAllowedEntry[] = [];

    for (const email of [...envEmails].sort((a, b) => a.localeCompare(b))) {
      const dbRecord = dbByEmail.get(email);
      admins.push({
        email,
        source: dbRecord ? 'both' : 'env',
        removable: false,
        nonRemovableReason: 'env_protected',
        isCurrentUser: email === currentEmail,
        addedBy: dbRecord ? dbRecord.addedBy : null,
        addedAt: dbRecord ? dbRecord.addedAt.toISOString() : null,
      });
    }

    for (const [email, rec] of dbByEmail) {
      if (envEmails.has(email)) {
        continue;
      }
      const isCurrentUser = email === currentEmail;
      admins.push({
        email,
        source: 'database',
        removable: !isCurrentUser,
        nonRemovableReason: isCurrentUser ? 'self' : null,
        isCurrentUser,
        addedBy: rec.addedBy,
        addedAt: rec.addedAt.toISOString(),
      });
    }

    res.status(200).json({ admins, currentUserEmail: currentEmail });
  });

  router.post('/', async (req: RequestWithAdminSession, res) => {
    const parsed = AddAdminSchema.safeParse(req.body);
    const normalized = parsed.success ? parsed.data.email.trim().toLowerCase() : '';
    if (!parsed.success || !isValidEmail(normalized)) {
      res.status(400).json({
        error: {
          code: 'INVALID_EMAIL',
          message: 'Ingresá un correo electrónico válido.',
        },
      });
      return;
    }

    const actorEmail = (req.adminUser?.email ?? '').trim().toLowerCase();
    if (!actorEmail) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Se requiere una sesión administrativa activa.',
        },
      });
      return;
    }

    if (getAllowedAdminEmails().includes(normalized)) {
      res.status(409).json({
        error: {
          code: 'ADMIN_ALREADY_EXISTS',
          message: 'Este correo ya está autorizado desde la configuración del servidor.',
        },
      });
      return;
    }

    let record: AdminAllowedEmailRecord;
    try {
      record = await repository.add(normalized, actorEmail);
    } catch (err) {
      if ((err as { code?: string })?.code === '23505') {
        res.status(409).json({
          error: {
            code: 'ADMIN_ALREADY_EXISTS',
            message: 'Este correo ya está autorizado como administrador.',
          },
        });
        return;
      }
      throw err;
    }

    const isCurrentUser = record.email === actorEmail;
    res.status(201).json({
      ok: true,
      message: 'Administrador agregado.',
      admin: {
        email: record.email,
        source: 'database',
        removable: !isCurrentUser,
        nonRemovableReason: isCurrentUser ? 'self' : null,
        isCurrentUser,
        addedBy: record.addedBy,
        addedAt: record.addedAt.toISOString(),
      } satisfies AdminAllowedEntry,
    });
  });

  router.delete('/:email', async (req: RequestWithAdminSession, res) => {
    const targetEmail = String(req.params.email ?? '').trim().toLowerCase();
    if (!isValidEmail(targetEmail)) {
      res.status(400).json({
        error: {
          code: 'INVALID_EMAIL',
          message: 'Correo electrónico inválido.',
        },
      });
      return;
    }

    const actorEmail = (req.adminUser?.email ?? '').trim().toLowerCase();
    if (!actorEmail) {
      res.status(401).json({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Se requiere una sesión administrativa activa.',
        },
      });
      return;
    }

    if (getAllowedAdminEmails().includes(targetEmail)) {
      res.status(409).json({
        error: {
          code: 'CANNOT_REMOVE_ENV_ADMIN',
          message: 'Este administrador está definido en el servidor y no se puede quitar desde el panel.',
        },
      });
      return;
    }

    if (targetEmail === actorEmail) {
      res.status(400).json({
        error: {
          code: 'CANNOT_REMOVE_SELF',
          message: 'No podés quitarte tu propio acceso de administrador.',
        },
      });
      return;
    }

    const result = await repository.removeAndRevokeSessions(targetEmail);
    if (!result.removed) {
      res.status(404).json({
        error: {
          code: 'ADMIN_NOT_FOUND',
          message: 'No se encontró ese administrador en la lista del panel.',
        },
      });
      return;
    }

    res.status(200).json({
      ok: true,
      message: 'Administrador quitado y sesiones revocadas.',
      email: targetEmail,
      revokedSessions: result.revokedSessions,
    });
  });

  return router;
}
