import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PreinscriptionStartCard } from './PreinscriptionStartCard.js';

describe('PreinscriptionStartCard', () => {
  it('explica la preinscripción, los documentos y permite comenzar', () => {
    const onStart = vi.fn();

    render(
      <PreinscriptionStartCard
        title="Diploma en Educación"
        documentSummary={[
          { label: 'Documento de identidad', required: true },
          { label: 'Curriculum Vitae', required: false },
        ]}
        sectionCount={5}
        onStart={onStart}
        disabled={false}
      />
    );

    expect(screen.getByRole('heading', { name: 'Antes de comenzar' })).toBeInTheDocument();
    expect(screen.getByText('Diploma en Educación')).toBeInTheDocument();
    expect(screen.getByText(/5 secciones/i)).toBeInTheDocument();
    expect(screen.getByText('Documento de identidad')).toBeInTheDocument();
    expect(screen.getByText(/obligatorio/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Comenzar preinscripción/i })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: /Comenzar preinscripción/i }));
    expect(onStart).toHaveBeenCalledOnce();
  });

  it('no expone campos del formulario mientras la persona no comienza', () => {
    render(
      <PreinscriptionStartCard
        title="Seminario"
        documentSummary={[]}
        sectionCount={4}
        onStart={vi.fn()}
        disabled
      />
    );

    expect(screen.queryByLabelText(/Primer nombre/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Comenzar preinscripción/i })).toBeDisabled();
  });
});

describe('PreinscriptionStartCard ayudas y siguientes pasos (R1)', () => {
  const base = { title: 'Maestría X', sectionCount: 5, onStart: vi.fn(), disabled: false };

  it('muestra la ayuda de cada documento enlazada con aria-describedby', () => {
    render(
      <PreinscriptionStartCard
        {...base}
        documentSummary={[
          { label: 'Primera carta de recomendación', required: true, helpText: 'Debe estar firmada.' },
          { label: 'Curriculum Vitae', required: true },
        ]}
      />,
    );
    const hint = screen.getByText('Debe estar firmada.');
    expect(hint).toHaveClass('field-hint');
    expect(hint.id).toMatch(/^.+-help-0$/);
    expect(hint.closest('li')).toHaveAttribute('aria-describedby', hint.id);
    expect(screen.getByText('Curriculum Vitae').closest('li')).not.toHaveAttribute('aria-describedby');
  });

  it('muestra los pasos y la frase de inglés solo cuando se pasan', () => {
    const { rerender } = render(
      <PreinscriptionStartCard
        {...base}
        documentSummary={[]}
        nextSteps={['Paso uno.', 'Paso dos.']}
        languageNotice="Se requiere comprender textos en inglés u otra lengua extranjera."
      />,
    );
    expect(screen.getByRole('heading', { name: /Qué sigue después/i })).toBeInTheDocument();
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(expect.arrayContaining(['Paso uno.', 'Paso dos.']));
    expect(screen.getByText('Se requiere comprender textos en inglés u otra lengua extranjera.')).toBeInTheDocument();

    rerender(<PreinscriptionStartCard {...base} documentSummary={[]} />);
    expect(screen.queryByText('Paso uno.')).not.toBeInTheDocument();
    expect(screen.queryByText(/lengua extranjera/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Qué sigue después/i })).not.toBeInTheDocument();
  });
});
