import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { TargetPage } from './TargetPage.js';
import { apiClient, ApiError } from '../api/client.js';
import { MAESTRIA_NEXT_STEPS, type FormDefinition } from '@flacso/contracts';

const tracking = vi.hoisted(() => ({
  trackFormView: vi.fn(), trackFormStart: vi.fn(), trackFormError: vi.fn(), trackSubmitApplication: vi.fn(),
}));
vi.mock('../api/meta-pixel.js', () => tracking);

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof import('../api/client.js')>('../api/client.js');
  return {
    ...actual,
    apiClient: {
      listTargets: vi.fn(),
      getTarget: vi.fn(),
      submit: vi.fn(),
      getPublicConfig: vi.fn(),
    },
  };
});

describe('TargetPage Component', () => {
  const mockForm: FormDefinition = {
    targetId: 'davia-c11',
    title: 'DAVIA Cohorte 11',
    kind: 'academic_offer',
    offerType: 'diploma',
    registrationOpen: true,
    configRevision: 'rev-davia',
    effectiveRevision: 'rev-davia',
    profileVersionId: 'ver_diploma_v1',
    steps: [],
    inputs: [
      { key: 'nombre', label: 'Nombre', type: 'text', required: true, position: 1 },
      { key: 'email', label: 'Correo electrónico', type: 'email', required: true, position: 2 },
    ],
    documents: [],
    orientations: [],
    mentions: [],
  };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(apiClient.getPublicConfig).mockResolvedValue({ recaptcha: { enabled: false } });
  });

  it('renders form and successfully submits, displaying confirmation', async () => {
    vi.mocked(apiClient.getTarget).mockResolvedValue(mockForm);
    vi.mocked(apiClient.submit).mockResolvedValue({ submissionId: 'sub_test123' });

    render(<TargetPage targetId="davia-c11" onBack={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('DAVIA Cohorte 11')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Nombre/i), { target: { value: 'Martina' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'martina@example.com' } });

    fireEvent.click(screen.getByRole('button', { name: /Enviar preinscripción/i }));

    await waitFor(() => {
      expect(screen.getByText(/¡Preinscripción enviada con éxito!/i)).toBeInTheDocument();
      expect(screen.getByText(/sub_test123/)).toBeInTheDocument();
    });
  });

  it('registra form_view y form_start una sola vez y form_error con el código del servidor', async () => {
    vi.mocked(apiClient.getTarget).mockResolvedValue({ ...mockForm, offerCode: 'davia' });
    vi.mocked(apiClient.submit).mockRejectedValue(new ApiError(400, 'TOTAL_SIZE_EXCEEDED', 'Demasiado grande', undefined, undefined, 'cv'));

    render(<TargetPage targetId="davia-c11" onBack={vi.fn()} />);
    await waitFor(() => expect(tracking.trackFormView).toHaveBeenCalledTimes(1));
    expect(tracking.trackFormView).toHaveBeenCalledWith({ offerCode: 'davia', offerType: 'oferta' });

    fireEvent.focus(screen.getByLabelText(/Nombre/i));
    fireEvent.focus(screen.getByLabelText(/Correo electrónico/i));
    expect(tracking.trackFormStart).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText(/Nombre/i), { target: { value: 'Martina' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'martina@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar preinscripción/i }));
    await waitFor(() => expect(tracking.trackFormError).toHaveBeenCalledWith('TOTAL_SIZE_EXCEEDED', 'cv'));
    expect(tracking.trackFormView).toHaveBeenCalledTimes(1);
  });

  it('handles stale revision error from API and displays error message', async () => {
    vi.mocked(apiClient.getTarget).mockResolvedValue(mockForm);
    vi.mocked(apiClient.submit).mockRejectedValue(
      new ApiError(
        409,
        'STALE_REVISION',
        'El formulario ha sido actualizado. Por favor recargue la página.',
        { _form: ['El formulario ha sido actualizado. Por favor recargue la página.'] }
      )
    );

    render(<TargetPage targetId="davia-c11" onBack={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('DAVIA Cohorte 11')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Nombre/i), { target: { value: 'Martina' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'martina@example.com' } });

    fireEvent.click(screen.getByRole('button', { name: /Enviar preinscripción/i }));

    await waitFor(() => {
      expect(screen.getByText(/El formulario ha sido actualizado/i)).toBeInTheDocument();
    });
  });
});

describe('TargetPage éxito: siguientes pasos (R1)', () => {
  const formOf = (offerType: string): FormDefinition => ({
    targetId: 't1',
    title: 'Oferta',
    kind: offerType === 'seminar' ? 'seminar' : 'academic_offer',
    offerType,
    registrationOpen: true,
    configRevision: 'rev',
    effectiveRevision: 'rev',
    profileVersionId: 'v',
    steps: [],
    inputs: [
      { key: 'nombre', label: 'Nombre', type: 'text', required: true, position: 1 },
      { key: 'email', label: 'Correo electrónico', type: 'email', required: true, position: 2 },
    ],
    documents: [],
    orientations: [],
    mentions: [],
  });

  async function enviar(offerType: string) {
    vi.mocked(apiClient.getTarget).mockResolvedValue(formOf(offerType));
    vi.mocked(apiClient.submit).mockResolvedValue({ submissionId: 'sub_ok' });
    render(<TargetPage targetId="t1" onBack={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText(/Nombre/i)).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Nombre/i), { target: { value: 'Martina' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'martina@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar preinscripción/i }));
    await waitFor(() => expect(screen.getByText(/¡Preinscripción enviada con éxito!/i)).toBeInTheDocument());
  }

  it('maestría: muestra los 5 pasos y no la línea genérica', async () => {
    await enviar('maestria');
    const items = Array.from(document.querySelectorAll('.success-next li')).map((li) => li.textContent);
    expect(items).toEqual(MAESTRIA_NEXT_STEPS);
    expect(items).toHaveLength(5);
    expect(screen.queryByText(/se comunicará contigo si necesita algo más/i)).not.toBeInTheDocument();
  });

  it.each(['diploma', 'seminar'])('%s: conserva la línea genérica', async (offerType) => {
    await enviar(offerType);
    const items = Array.from(document.querySelectorAll('.success-next li')).map((li) => li.textContent);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatch(/se comunicará contigo si necesita algo más/i);
    expect(screen.queryByText(/Entrevista de admisión/i)).not.toBeInTheDocument();
  });
});
