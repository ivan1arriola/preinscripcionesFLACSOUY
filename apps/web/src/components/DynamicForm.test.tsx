import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DynamicForm } from './DynamicForm.js';
import type { FormDefinition } from '@flacso/contracts';

describe('DynamicForm Component', () => {
  const openForm: FormDefinition = {
    targetId: 'davia-c11',
    title: 'DAVIA Cohorte 11',
    kind: 'academic_offer',
    offerType: 'diploma',
    profileVersionId: 'diploma-v1',
    effectiveRevision: 'rev-1',
    registrationOpen: true,
    configRevision: 'rev-1',
    steps: [],
    documents: [],
    inputs: [
      { key: 'nombre', label: 'Nombre', type: 'text', required: true, position: 1 },
      { key: 'email', label: 'Correo electrónico', type: 'email', required: true, position: 2 },
      { key: 'telefono', label: 'Teléfono', type: 'tel', required: false, position: 3 },
      {
        key: 'orientacion',
        label: 'Orientación',
        type: 'select',
        required: true,
        position: 4,
        optionsSource: 'wordpress.orientaciones',
      },
      {
        key: 'mencion',
        label: 'Mención',
        type: 'select',
        required: false,
        position: 5,
        optionsSource: 'wordpress.menciones',
      },
    ],
    orientations: ['Educación', 'Políticas Públicas'],
    mentions: ['Tecnología Educativa', 'Innovación Pública'],
  };

  it('renders all configured fields and labels', () => {
    render(<DynamicForm form={openForm} onSubmit={vi.fn()} />);

    expect(screen.getByLabelText(/Nombre/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Correo electrónico/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Teléfono/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Orientación/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enviar preinscripción/i })).toBeInTheDocument();
  });

  it('validates required fields client-side before submit', async () => {
    const onSubmit = vi.fn();
    render(<DynamicForm form={openForm} onSubmit={onSubmit} />);

    fireEvent.click(screen.getByRole('button', { name: /Enviar preinscripción/i }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/El campo Nombre es obligatorio/i)).toBeInTheDocument();
  });

  it('shows orientation and mention as independent choices', () => {
    render(<DynamicForm form={openForm} onSubmit={vi.fn()} />);

    const orientacionSelect = screen.getByLabelText(/Orientación/i);

    fireEvent.change(orientacionSelect, { target: { value: 'Educación' } });
    expect(screen.getByText('Tecnología Educativa')).toBeInTheDocument();
    expect(screen.getByText('Innovación Pública')).toBeInTheDocument();
  });

  it('disables submit when registration is closed', () => {
    const closedForm: FormDefinition = {
      ...openForm,
      registrationOpen: false,
    };

    render(<DynamicForm form={closedForm} onSubmit={vi.fn()} />);

    const submitBtn = screen.getByRole('button', { name: /Inscripción cerrada/i });
    expect(submitBtn).toBeDisabled();
    expect(screen.getByText(/Preinscripción cerrada/i)).toBeInTheDocument();
  });

  it('valida lenguas y fuenteDetalle cuando fuente es Otro, y limpia fuenteDetalle al cambiar de canal', () => {
    const channelForm: FormDefinition = {
      ...openForm,
      inputs: [
        { key: 'lenguas', label: '¿En qué lenguas extranjeras podés leer textos?', type: 'checkbox_group', required: true, position: 1 },
        { key: 'fuente', label: '¿Cuál fue el principal medio por el que conociste esta propuesta?', type: 'select', required: true, position: 2 },
        { key: 'fuenteDetalle', label: 'Detalle del canal', type: 'text', required: false, position: 3 },
      ],
      orientations: [],
      mentions: [],
    };
    const onSubmit = vi.fn();
    render(<DynamicForm form={channelForm} onSubmit={onSubmit} />);

    fireEvent.click(screen.getByRole('checkbox', { name: 'Otra' }));
    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio/i), { target: { value: 'Otro' } });
    fireEvent.click(screen.getByRole('button', { name: /Enviar preinscripción/i }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Indicá cuál otra lengua/i)).toBeInTheDocument();
    expect(screen.getByText(/Indicá cuál fue el medio/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/¿Cuál\?/i, { selector: '#input-lenguas-otra' }), { target: { value: 'alemán' } });
    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio/i), { target: { value: 'Web' } });
    expect(document.getElementById('input-fuenteDetalle')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio/i), { target: { value: 'Evento' } });
    expect(screen.getByLabelText(/¿Qué evento o charla\?/i)).toHaveValue('');
  });

  it('rechaza valores fuera de RECOMMENDATION_DETAIL_OPTIONS cuando fuente es Recomendacion', () => {
    const recForm: FormDefinition = {
      ...openForm,
      inputs: [
        { key: 'fuente', label: '¿Cuál fue el principal medio por el que conociste esta propuesta?', type: 'select', required: true, position: 1 },
        { key: 'fuenteDetalle', label: 'Detalle del canal', type: 'text', required: false, position: 2 },
      ],
      orientations: [],
      mentions: [],
    };
    const onSubmit = vi.fn();
    render(<DynamicForm form={recForm} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio/i), { target: { value: 'Recomendacion' } });
    const detailSelect = screen.getByLabelText(/¿Quién te la recomendó\?/i) as HTMLSelectElement;
    // Simula un valor ajeno a las opciones permitidas inyectado en el DOM
    const badOption = document.createElement('option');
    badOption.value = 'Juan Pérez';
    badOption.text = 'Juan Pérez';
    detailSelect.appendChild(badOption);
    fireEvent.change(detailSelect, { target: { value: 'Juan Pérez' } });

    fireEvent.click(screen.getByRole('button', { name: /Enviar preinscripción/i }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/La opción de recomendación seleccionada no es válida/i)).toBeInTheDocument();
  });
});
