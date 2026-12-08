import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WizardProgress } from './WizardProgress.js';

describe('WizardProgress', () => {
  it('muestra el paso actual y una barra compacta sin exigir scroll horizontal', () => {
    render(
      <WizardProgress
        steps={[
          { id: 'personal', title: 'Datos personales', order: 1 },
          { id: 'contacto', title: 'Residencia y contacto', order: 2 },
          { id: 'academico', title: 'Trayectoria académica', order: 3 },
        ]}
        currentStepIndex={1}
        highestStepReached={1}
        onStepClick={vi.fn()}
      />
    );

    expect(screen.getByText('Paso 2 de 3')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByRole('button', { name: /Datos personales/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Trayectoria académica/i })).toBeDisabled();
  });

  it('deshabilita los pasos visitados y no invoca onStepClick cuando disabled es true', () => {
    const onStepClick = vi.fn();
    render(
      <WizardProgress
        steps={[
          { id: 'personal', title: 'Datos personales', order: 1 },
          { id: 'contacto', title: 'Residencia y contacto', order: 2 },
          { id: 'academico', title: 'Trayectoria académica', order: 3 },
        ]}
        currentStepIndex={1}
        highestStepReached={2}
        onStepClick={onStepClick}
        disabled
      />
    );

    const personalBtn = screen.getByRole('button', { name: /Datos personales/i });
    const academicoBtn = screen.getByRole('button', { name: /Trayectoria académica/i });
    expect(screen.getByRole('list')).toHaveClass('stepper--locked');
    expect(personalBtn).toBeDisabled();
    expect(academicoBtn).toBeDisabled();

    fireEvent.click(personalBtn);
    fireEvent.click(academicoBtn);
    expect(onStepClick).not.toHaveBeenCalled();
  });
});
