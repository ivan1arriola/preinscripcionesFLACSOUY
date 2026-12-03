import React, { useEffect, useRef, useState } from 'react';
import { apiClient, ApiError, type AdminAllowedEntry } from '../api/client.js';

interface AdminAdminsSettingsCardProps {
  csrfToken: string;
  onUnauthorized?: () => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SOURCE_LABELS: Record<AdminAllowedEntry['source'], string> = {
  env: 'Servidor',
  database: 'Panel',
  both: 'Servidor y panel',
};

const SOURCE_BADGE_CLASSES: Record<AdminAllowedEntry['source'], string> = {
  env: 'admin-admins-badge--env',
  database: 'admin-admins-badge--db',
  both: 'admin-admins-badge--both',
};

function getNonRemovableText(reason: AdminAllowedEntry['nonRemovableReason']): string {
  if (reason === 'env_protected') {
    return 'Protegido por el servidor (ADMIN_ALLOWED_EMAILS): no se puede quitar desde el panel.';
  }
  if (reason === 'self') {
    return 'Tu cuenta actual: no podés quitarte tu propio acceso.';
  }
  return 'Esta cuenta no se puede quitar desde el panel.';
}

function formatAddedAt(addedAt: string | null): string | null {
  if (!addedAt) return null;
  const parsed = new Date(addedAt);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('es-UY', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(parsed);
}

function mergeAdminEntry(current: AdminAllowedEntry[], added: AdminAllowedEntry): AdminAllowedEntry[] {
  const normalized = added.email.trim().toLowerCase();
  const filtered = current.filter((item) => item.email.trim().toLowerCase() !== normalized);
  return [...filtered, added];
}

export const AdminAdminsSettingsCard: React.FC<AdminAdminsSettingsCardProps> = ({
  csrfToken,
  onUnauthorized,
}) => {
  const [admins, setAdmins] = useState<AdminAllowedEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [removingEmail, setRemovingEmail] = useState<string | null>(null);
  const [confirmingEmail, setConfirmingEmail] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const removeButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const pendingFocusRestoreEmailRef = useRef<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    apiClient
      .getAdminUsers()
      .then((data) => {
        if (!mounted) return;
        setAdmins(data.admins);
        setLoadError(null);
      })
      .catch((err) => {
        if (!mounted) return;
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorizedRef.current?.();
        }
        setLoadError(err instanceof ApiError ? err.message : 'No se pudo cargar la lista de administradores.');
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (confirmingEmail !== null) {
      cancelButtonRef.current?.focus();
      return;
    }

    const restoreEmail = pendingFocusRestoreEmailRef.current;
    if (restoreEmail) {
      pendingFocusRestoreEmailRef.current = null;
      if (admins.some((item) => item.email === restoreEmail)) {
        removeButtonRefs.current.get(restoreEmail)?.focus();
      }
    }
  }, [confirmingEmail, admins]);

  const handleCancelConfirm = (email: string) => {
    pendingFocusRestoreEmailRef.current = email;
    setConfirmingEmail(null);
  };

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalizedEmail = emailInput.trim().toLowerCase();
    setFormError(null);
    setActionError(null);
    setStatusMessage(null);

    if (!normalizedEmail || !EMAIL_REGEX.test(normalizedEmail)) {
      setFormError('Ingresá un correo electrónico válido.');
      return;
    }

    setAdding(true);
    try {
      const res = await apiClient.addAdminUser(csrfToken, normalizedEmail);
      setAdmins((prev) => mergeAdminEntry(prev, res.admin));
      setEmailInput('');
      setLoadError(null);
      setStatusMessage(`${res.message} (${res.admin.email})`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorizedRef.current?.();
      }
      setFormError(err instanceof ApiError ? err.message : 'No se pudo agregar el administrador.');
    } finally {
      setAdding(false);
    }
  };

  const handleConfirmRemove = async (email: string) => {
    setActionError(null);
    setFormError(null);
    setStatusMessage(null);
    setRemovingEmail(email);

    try {
      const res = await apiClient.removeAdminUser(csrfToken, email);
      pendingFocusRestoreEmailRef.current = null;
      setAdmins((prev) => prev.filter((item) => item.email.toLowerCase() !== res.email.toLowerCase()));
      setConfirmingEmail(null);
      const sessionsNote =
        res.revokedSessions === 1
          ? 'Se revocó 1 sesión activa.'
          : res.revokedSessions > 1
            ? `Se revocaron ${res.revokedSessions} sesiones activas.`
            : 'No tenía sesiones activas.';
      setStatusMessage(`${res.message} ${sessionsNote}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorizedRef.current?.();
      }
      setActionError(err instanceof ApiError ? err.message : 'No se pudo quitar el administrador.');
    } finally {
      setRemovingEmail(null);
    }
  };

  const bannerError = loadError ?? actionError;

  return (
    <section className="admin-admins-card" aria-labelledby="admin-admins-heading">
      <header className="admin-admins-header">
        <h2 id="admin-admins-heading" className="admin-admins-title">
          Administradores del panel
        </h2>
        <p className="admin-admins-subtitle">
          Definí qué cuentas de Google pueden ingresar al panel. Las cuentas configuradas en el servidor están protegidas y no se pueden quitar desde acá.
        </p>
      </header>

      {bannerError && (
        <div className="admin-admins-alert admin-admins-alert--error" role="alert">
          {bannerError}
        </div>
      )}

      {statusMessage && (
        <div className="admin-admins-alert admin-admins-alert--status" role="status" aria-live="polite">
          {statusMessage}
        </div>
      )}

      <form className="admin-admins-form" onSubmit={handleAdd} noValidate>
        <label htmlFor="admin-allowed-email-input" className="admin-admins-label">
          Correo de Google
        </label>
        <div className="admin-admins-form-row">
          <input
            id="admin-allowed-email-input"
            type="email"
            value={emailInput}
            onChange={(event) => setEmailInput(event.target.value)}
            placeholder="persona@ejemplo.edu.uy"
            autoComplete="email"
            disabled={adding}
            aria-invalid={Boolean(formError)}
            aria-describedby={formError ? 'admin-allowed-email-error' : undefined}
            className="admin-admins-input"
          />
          <button
            type="submit"
            disabled={adding}
            className="admin-admins-btn admin-admins-btn--primary"
          >
            {adding ? 'Agregando...' : 'Agregar administrador'}
          </button>
        </div>
        {formError && (
          <div
            id="admin-allowed-email-error"
            className="admin-admins-alert admin-admins-alert--error admin-admins-form-error"
            role="alert"
          >
            {formError}
          </div>
        )}
      </form>

      {loading ? (
        <p className="admin-admins-state" aria-live="polite">
          Cargando administradores autorizados...
        </p>
      ) : !loadError && admins.length === 0 ? (
        <p className="admin-admins-state">
          No hay administradores autorizados configurados en este momento.
        </p>
      ) : admins.length > 0 ? (
        <ul className="admin-admins-list" aria-label="Lista de administradores autorizados">
          {admins.map((admin) => {
            const formattedDate = formatAddedAt(admin.addedAt);
            const isConfirming = confirmingEmail === admin.email;
            const isRemoving = removingEmail === admin.email;

            return (
              <li key={admin.email} className="admin-admins-row">
                <div className="admin-admins-identity">
                  <div className="admin-admins-identity-top">
                    <span className="admin-admins-email">{admin.email}</span>
                    <div className="admin-admins-badges">
                      <span className={`admin-admins-badge ${SOURCE_BADGE_CLASSES[admin.source]}`}>
                        {SOURCE_LABELS[admin.source]}
                      </span>
                      {admin.isCurrentUser && (
                        <span className="admin-admins-badge admin-admins-badge--self">
                          Tu cuenta
                        </span>
                      )}
                    </div>
                  </div>
                  {admin.addedBy && (
                    <p className="admin-admins-meta">
                      Agregado por {admin.addedBy}
                      {formattedDate ? ` (${formattedDate})` : ''}
                    </p>
                  )}
                </div>

                <div className="admin-admins-actions">
                  {!admin.removable ? (
                    <p className="admin-admins-reason">
                      {getNonRemovableText(admin.nonRemovableReason)}
                    </p>
                  ) : isConfirming ? (
                    <div
                      className="admin-admins-confirm"
                      role="region"
                      aria-label={`Confirmar baja de ${admin.email}`}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape' && !isRemoving) {
                          handleCancelConfirm(admin.email);
                        }
                      }}
                    >
                      <p className="admin-admins-confirm-text">
                        ¿Quitar a {admin.email}? Se revocarán de inmediato todas sus sesiones activas.
                      </p>
                      <div className="admin-admins-confirm-actions">
                        <button
                          type="button"
                          disabled={isRemoving}
                          onClick={() => handleConfirmRemove(admin.email)}
                          className="admin-admins-btn admin-admins-btn--danger-solid"
                        >
                          {isRemoving ? 'Quitando...' : 'Confirmar baja'}
                        </button>
                        <button
                          ref={cancelButtonRef}
                          type="button"
                          disabled={isRemoving}
                          onClick={() => handleCancelConfirm(admin.email)}
                          className="admin-admins-btn admin-admins-btn--ghost"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      ref={(element) => {
                        if (element) {
                          removeButtonRefs.current.set(admin.email, element);
                        } else {
                          removeButtonRefs.current.delete(admin.email);
                        }
                      }}
                      type="button"
                      disabled={removingEmail !== null}
                      onClick={() => {
                        setActionError(null);
                        setFormError(null);
                        setStatusMessage(null);
                        pendingFocusRestoreEmailRef.current = null;
                        setConfirmingEmail(admin.email);
                      }}
                      className="admin-admins-btn admin-admins-btn--danger"
                    >
                      Quitar acceso
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
};
