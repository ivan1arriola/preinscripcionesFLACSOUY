import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminMarketingTrackingCard } from './AdminMarketingTrackingCard.js';
import { apiClient } from '../api/client.js';

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof import('../api/client.js')>('../api/client.js');
  return {
    ...actual,
    apiClient: {
      getTrackingSettings: vi.fn(),
      updateTrackingSettings: vi.fn(),
      testMetaTracking: vi.fn(),
      testGa4Tracking: vi.fn(),
    },
  };
});

const tracking = {
  meta: { pixelId: '123456', hasAccessToken: true, testEventCode: 'TEST123' },
  ga4: { measurementId: 'G-OLD123', hasApiSecret: true },
};

describe('AdminMarketingTrackingCard', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(apiClient.getTrackingSettings).mockResolvedValue({
      tracking,
      sources: { meta: 'servidor', ga4: 'servidor' },
    });
  });

  it('updates only changed public fields, keeping environment fallbacks out of panel settings', async () => {
    vi.mocked(apiClient.updateTrackingSettings).mockResolvedValue({
      ok: true,
      tracking: { ...tracking, ga4: { ...tracking.ga4, measurementId: 'G-NEW123' } },
      sources: { meta: 'servidor', ga4: 'panel' },
    });
    render(<AdminMarketingTrackingCard csrfToken="csrf-token" />);

    fireEvent.change(await screen.findByLabelText(/ID de medición/), { target: { value: 'G-NEW123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración' }));

    await waitFor(() => {
      expect(apiClient.updateTrackingSettings).toHaveBeenCalledWith('csrf-token', {
        ga4MeasurementId: 'G-NEW123',
      });
    });
    expect(screen.getAllByText('Configurado · ••••••••')).toHaveLength(2);
    expect(screen.queryByDisplayValue('meta-token')).not.toBeInTheDocument();
  });

  it('requires an explicit replace step and lets the user cancel it', async () => {
    render(<AdminMarketingTrackingCard csrfToken="csrf-token" />);
    await screen.findByLabelText(/ID de medición/);

    fireEvent.click(screen.getAllByRole('button', { name: 'Reemplazar' })[0]!);
    expect(screen.getByText('Vas a sobrescribir el valor actual. Al guardar, el anterior se pierde.')).toBeInTheDocument();
    expect(screen.getByLabelText('Token de Conversions API')).toHaveValue('');

    fireEvent.click(screen.getAllByRole('button', { name: 'Cancelar' })[0]!);
    expect(screen.queryByText('Vas a sobrescribir el valor actual. Al guardar, el anterior se pierde.')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Token de Conversions API')).not.toBeInTheDocument();
    expect(apiClient.updateTrackingSettings).not.toHaveBeenCalled();
  });

  it('does not show editable blank settings after a failed load and allows retry', async () => {
    vi.mocked(apiClient.getTrackingSettings).mockRejectedValueOnce(new Error('offline'));
    render(<AdminMarketingTrackingCard csrfToken="csrf-token" />);

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar la configuración de Meta y GA4.');
    expect(screen.queryByLabelText(/ID de medición/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByLabelText(/ID de medición/)).toHaveValue('G-OLD123');
  });
});
