import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { AdminAdminsSettingsCard } from './AdminAdminsSettingsCard.js';
import { apiClient, ApiError, type AdminAllowedEntry } from '../api/client.js';

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof import('../api/client.js')>('../api/client.js');
  return {
    ...actual,
    apiClient: {
      getAdminUsers: vi.fn(),
      addAdminUser: vi.fn(),
      removeAdminUser: vi.fn(),
    },
  };
});

const ENV_ADMIN: AdminAllowedEntry = {
  email: 'root@example.test',
  source: 'env',
  removable: false,
  nonRemovableReason: 'env_protected',
  isCurrentUser: false,
  addedBy: null,
  addedAt: null,
};

const BOTH_ADMIN: AdminAllowedEntry = {
  email: 'mixto@example.test',
  source: 'both',
  removable: false,
  nonRemovableReason: 'env_protected',
  isCurrentUser: false,
  addedBy: 'root@example.test',
  addedAt: '2026-12-03T14:00:00.000Z',
};

const SELF_ADMIN: AdminAllowedEntry = {
  email: 'actual@example.test',
  source: 'database',
  removable: false,
  nonRemovableReason: 'self',
  isCurrentUser: true,
  addedBy: 'root@example.test',
  addedAt: '2026-12-03T14:15:00.000Z',
};

const DB_ADMIN: AdminAllowedEntry = {
  email: 'equipo@example.test',
  source: 'database',
  removable: true,
  nonRemovableReason: null,
  isCurrentUser: false,
  addedBy: 'actual@example.test',
  addedAt: '2026-12-03T14:30:00.000Z',
};

describe('AdminAdminsSettingsCard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders env, database, both and current user entries with visible non-removable reasons and no remove button for them', async () => {
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [ENV_ADMIN, BOTH_ADMIN, SELF_ADMIN, DB_ADMIN],
      currentUserEmail: 'actual@example.test',
    });

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);

    expect(screen.getByText('Cargando administradores autorizados...')).toBeInTheDocument();

    const list = await screen.findByRole('list', { name: 'Lista de administradores autorizados' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    const [envItem, bothItem, selfItem, dbItem] = items;
    if (!envItem || !bothItem || !selfItem || !dbItem) {
      throw new Error('Expected 4 admin list items');
    }

    // env
    expect(within(envItem).getByText('root@example.test')).toBeInTheDocument();
    expect(within(envItem).getByText('Servidor')).toBeInTheDocument();
    expect(within(envItem).getByText(/Protegido por el servidor \(ADMIN_ALLOWED_EMAILS\)/)).toBeInTheDocument();
    expect(within(envItem).queryByRole('button', { name: 'Quitar acceso' })).not.toBeInTheDocument();

    // both
    expect(within(bothItem).getByText('mixto@example.test')).toBeInTheDocument();
    expect(within(bothItem).getByText('Servidor y panel')).toBeInTheDocument();
    expect(within(bothItem).getByText(/Agregado por root@example\.test/)).toBeInTheDocument();
    expect(within(bothItem).getByText(/Protegido por el servidor \(ADMIN_ALLOWED_EMAILS\)/)).toBeInTheDocument();
    expect(within(bothItem).queryByRole('button', { name: 'Quitar acceso' })).not.toBeInTheDocument();

    // self (database + current user)
    expect(within(selfItem).getByText('actual@example.test')).toBeInTheDocument();
    expect(within(selfItem).getByText('Panel')).toBeInTheDocument();
    expect(within(selfItem).getByText('Tu cuenta')).toBeInTheDocument();
    expect(within(selfItem).getByText(/Tu cuenta actual: no podés quitarte tu propio acceso\./)).toBeInTheDocument();
    expect(within(selfItem).queryByRole('button', { name: 'Quitar acceso' })).not.toBeInTheDocument();

    // removable database admin
    expect(within(dbItem).getByText('equipo@example.test')).toBeInTheDocument();
    expect(within(dbItem).getByText('Panel')).toBeInTheDocument();
    expect(within(dbItem).getByRole('button', { name: 'Quitar acceso' })).toBeInTheDocument();
  });

  it('shows an empty state when no administrators are returned', async () => {
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [],
      currentUserEmail: 'actual@example.test',
    });

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);

    expect(
      await screen.findByText('No hay administradores autorizados configurados en este momento.'),
    ).toBeInTheDocument();
  });

  it('does not show the empty state or mark the email input invalid when initial getAdminUsers fails', async () => {
    vi.mocked(apiClient.getAdminUsers).mockRejectedValue(
      new ApiError(500, 'ADMIN_USERS_ERROR', 'No se pudo consultar la lista de administradores.'),
    );

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo consultar la lista de administradores.');
    expect(
      screen.queryByText('No hay administradores autorizados configurados en este momento.'),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText('Correo de Google')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByLabelText('Correo de Google')).not.toHaveAttribute('aria-describedby');
  });

  it('adds a valid email using addAdminUser, clears the input and announces success', async () => {
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [ENV_ADMIN],
      currentUserEmail: 'root@example.test',
    });
    vi.mocked(apiClient.addAdminUser).mockResolvedValue({
      ok: true,
      message: 'Administrador agregado.',
      admin: {
        email: 'nueva@example.test',
        source: 'database',
        removable: true,
        nonRemovableReason: null,
        isCurrentUser: false,
        addedBy: 'root@example.test',
        addedAt: '2026-12-03T16:00:00.000Z',
      },
    });

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);
    await screen.findByText('root@example.test');

    const input = screen.getByLabelText('Correo de Google');
    fireEvent.change(input, { target: { value: '  Nueva@Example.Test  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar administrador' }));

    await waitFor(() => {
      expect(apiClient.addAdminUser).toHaveBeenCalledWith('csrf-123', 'nueva@example.test');
    });

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Administrador agregado. (nueva@example.test)');
    expect(input).toHaveValue('');
    expect(screen.getByText('nueva@example.test')).toBeInTheDocument();
  });

  it('validates invalid email on client without calling API and preserves input on 409 API error', async () => {
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [ENV_ADMIN],
      currentUserEmail: 'root@example.test',
    });
    vi.mocked(apiClient.addAdminUser).mockRejectedValue(
      new ApiError(409, 'ADMIN_ALREADY_EXISTS', 'Este correo ya está autorizado como administrador.'),
    );

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);
    await screen.findByText('root@example.test');

    const input = screen.getByLabelText('Correo de Google');
    fireEvent.change(input, { target: { value: 'correo-invalido' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar administrador' }));

    const clientAlert = await screen.findByRole('alert');
    expect(clientAlert).toHaveTextContent('Ingresá un correo electrónico válido.');
    expect(apiClient.addAdminUser).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'admin-allowed-email-error');

    fireEvent.change(input, { target: { value: 'repetido@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar administrador' }));

    await waitFor(() => {
      expect(apiClient.addAdminUser).toHaveBeenCalledWith('csrf-123', 'repetido@example.test');
    });
    const apiAlert = await screen.findByRole('alert');
    expect(apiAlert).toHaveTextContent('Este correo ya está autorizado como administrador.');
    expect(input).toHaveValue('repetido@example.test');
  });

  it('focuses Cancelar when opening inline confirmation and restores focus to Quitar acceso on Cancelar or Escape without window.confirm', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [DB_ADMIN],
      currentUserEmail: 'actual@example.test',
    });

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);
    const removeButton = await screen.findByRole('button', { name: 'Quitar acceso' });

    fireEvent.click(removeButton);

    const region = screen.getByRole('region', { name: 'Confirmar baja de equipo@example.test' });
    expect(within(region).getByText(/¿Quitar a equipo@example\.test\? Se revocarán de inmediato todas sus sesiones activas\./)).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();

    const cancelBtn = within(region).getByRole('button', { name: 'Cancelar' });
    expect(cancelBtn).toHaveFocus();

    fireEvent.click(cancelBtn);
    expect(screen.queryByRole('region', { name: 'Confirmar baja de equipo@example.test' })).not.toBeInTheDocument();
    expect(apiClient.removeAdminUser).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Quitar acceso' })).toHaveFocus();

    // Reopen and close via Escape directly on document.activeElement (Cancelar button)
    fireEvent.click(screen.getByRole('button', { name: 'Quitar acceso' }));
    const reopenedRegion = screen.getByRole('region', { name: 'Confirmar baja de equipo@example.test' });
    const reopenedCancel = within(reopenedRegion).getByRole('button', { name: 'Cancelar' });
    expect(reopenedCancel).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? reopenedCancel, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Confirmar baja de equipo@example.test' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar acceso' })).toHaveFocus();

    confirmSpy.mockRestore();
  });

  it('calls removeAdminUser on Confirmar baja, removes row and announces revoked sessions (both >0 and 0)', async () => {
    const secondDbAdmin: AdminAllowedEntry = {
      ...DB_ADMIN,
      email: 'segundo@example.test',
    };
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [ENV_ADMIN, DB_ADMIN, secondDbAdmin],
      currentUserEmail: 'root@example.test',
    });
    vi.mocked(apiClient.removeAdminUser)
      .mockResolvedValueOnce({
        ok: true,
        message: 'Administrador quitado y sesiones revocadas.',
        email: 'equipo@example.test',
        revokedSessions: 2,
      })
      .mockResolvedValueOnce({
        ok: true,
        message: 'Administrador quitado y sesiones revocadas.',
        email: 'segundo@example.test',
        revokedSessions: 0,
      });

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);
    await screen.findByText('equipo@example.test');

    const removeButtons = screen.getAllByRole('button', { name: 'Quitar acceso' });
    const firstRemove = removeButtons[0];
    if (!firstRemove) {
      throw new Error('Expected first remove button');
    }
    fireEvent.click(firstRemove);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));

    await waitFor(() => {
      expect(apiClient.removeAdminUser).toHaveBeenCalledWith('csrf-123', 'equipo@example.test');
    });

    const status1 = await screen.findByRole('status');
    expect(status1).toHaveTextContent('Administrador quitado y sesiones revocadas. Se revocaron 2 sesiones activas.');
    expect(screen.queryByText('equipo@example.test')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Quitar acceso' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));

    await waitFor(() => {
      expect(apiClient.removeAdminUser).toHaveBeenCalledWith('csrf-123', 'segundo@example.test');
    });

    const status2 = await screen.findByRole('status');
    expect(status2).toHaveTextContent('Administrador quitado y sesiones revocadas. No tenía sesiones activas.');
    expect(screen.queryByText('segundo@example.test')).not.toBeInTheDocument();
    expect(screen.getByText('root@example.test')).toBeInTheDocument();
  });

  it('does not mark the email input invalid when removeAdminUser fails', async () => {
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [DB_ADMIN],
      currentUserEmail: 'actual@example.test',
    });
    vi.mocked(apiClient.removeAdminUser).mockRejectedValue(
      new ApiError(500, 'REMOVE_ADMIN_ERROR', 'No se pudo revocar la membresía.'),
    );

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Quitar acceso' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo revocar la membresía.');
    expect(screen.getByLabelText('Correo de Google')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByLabelText('Correo de Google')).not.toHaveAttribute('aria-describedby');
  });

  it('invokes onUnauthorized on 401 errors during load, add and remove', async () => {
    const onUnauthorized = vi.fn();

    // 1. Load 401
    vi.mocked(apiClient.getAdminUsers).mockRejectedValueOnce(
      new ApiError(401, 'UNAUTHORIZED', 'Sesión vencida'),
    );
    const { unmount } = render(
      <AdminAdminsSettingsCard csrfToken="csrf-123" onUnauthorized={onUnauthorized} />,
    );
    await waitFor(() => {
      expect(onUnauthorized).toHaveBeenCalledTimes(1);
    });
    unmount();

    // 2. Add 401 & Remove 401
    vi.mocked(apiClient.getAdminUsers).mockResolvedValue({
      admins: [DB_ADMIN],
      currentUserEmail: 'actual@example.test',
    });
    vi.mocked(apiClient.addAdminUser).mockRejectedValueOnce(
      new ApiError(401, 'UNAUTHORIZED', 'Sesión vencida'),
    );
    vi.mocked(apiClient.removeAdminUser).mockRejectedValueOnce(
      new ApiError(401, 'UNAUTHORIZED', 'Sesión vencida'),
    );

    render(<AdminAdminsSettingsCard csrfToken="csrf-123" onUnauthorized={onUnauthorized} />);
    await screen.findByText('equipo@example.test');

    fireEvent.change(screen.getByLabelText('Correo de Google'), { target: { value: 'otro@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar administrador' }));
    await waitFor(() => {
      expect(onUnauthorized).toHaveBeenCalledTimes(2);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Quitar acceso' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));
    await waitFor(() => {
      expect(onUnauthorized).toHaveBeenCalledTimes(3);
    });
  });
});
