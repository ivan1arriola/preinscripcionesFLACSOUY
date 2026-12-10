import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { InputDefinition } from '@flacso/contracts';
import { getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { UniversalFields } from './UniversalFields.js';

const inputs: InputDefinition[] = [
  { key: 'tipoDocumento', label: 'Tipo de documento', type: 'select', required: true, position: 1 },
  { key: 'documento', label: 'Número de documento', type: 'text', required: true, position: 2 },
  { key: 'paisEmisorDocumento', label: 'País emisor del documento', type: 'text', required: true, position: 3 },
  { key: 'celular', label: 'Celular', type: 'tel', required: true, position: 4 },
  { key: 'tieneConvenio', label: '¿Te corresponde algún convenio?', type: 'select', required: true, position: 5 },
  { key: 'aceptaDifusion', label: '¿Autorizás la difusión de imagen por parte de FLACSO Uruguay?', type: 'select', required: true, position: 6 },
];

describe('UniversalFields identity and contact controls', () => {
  it('uses the Uruguayan identity card flow and keeps the issuer country in place, fixed to Uruguay', () => {
    const onChange = vi.fn();
    render(<UniversalFields inputs={inputs} values={{ tipoDocumento: 'cedula_uruguaya' }} errors={{}} disabled={false} onChange={onChange} />);

    expect(screen.getByLabelText(/Cédula de identidad uruguaya/i)).toBeInTheDocument();
    // El campo no aparece ni desaparece según el documento: así el formulario no se mueve.
    expect(screen.getByLabelText(/País emisor del documento/i)).toBeDisabled();
    expect(screen.getByLabelText(/País emisor del documento/i)).toHaveValue('Uruguay');
    expect(onChange).toHaveBeenCalledWith('paisEmisorDocumento', 'Uruguay');

    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    expect(onChange).toHaveBeenLastCalledWith('documento', '3.456.789-4');
    expect(screen.getByText('Cédula válida.')).toBeInTheDocument();
  });

  it('normalizes the phone after selecting its country', () => {
    const onChange = vi.fn();
    render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={onChange} />);

    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: 'UY' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });

    expect(onChange).toHaveBeenLastCalledWith('celular', '099 123 456');
    fireEvent.blur(screen.getByLabelText(/^Celular/));
    expect(onChange).toHaveBeenLastCalledWith('celular', '+59899123456');
    expect(screen.getByText('Se guardará como +59899123456.')).toBeInTheDocument();
  });

  it('normalizes the phone on Enter keyDown without premature formatting on other keys', () => {
    const onChange = vi.fn();
    const { container } = render(
      <UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={onChange} />,
    );

    const phoneInput = container.querySelector('#input-celular') as HTMLInputElement;
    expect(phoneInput).toBeInTheDocument();

    fireEvent.change(phoneInput, { target: { value: '099 123 456' } });
    fireEvent.keyDown(phoneInput, { key: '6' });

    expect(onChange).toHaveBeenLastCalledWith('celular', '099 123 456');
    expect(onChange).not.toHaveBeenCalledWith('celular', '+59899123456');
    expect(screen.queryByText('Se guardará como +59899123456.')).not.toBeInTheDocument();

    fireEvent.keyDown(phoneInput, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('celular', '+59899123456');
    expect(screen.getByText('Se guardará como +59899123456.')).toBeInTheDocument();
  });

  it('does not replace the Salvadoran number while typing', () => {
    const onChange = vi.fn();
    render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: 'SV' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '70123456' } });
    expect(screen.getByLabelText(/^Celular/)).toHaveValue('70123456');
    fireEvent.blur(screen.getByLabelText(/^Celular/));
    expect(onChange).toHaveBeenLastCalledWith('celular', '+50370123456');
  });

  it('keeps El Salvador and +503 after unmounting and remounting the contact step', () => {
    const onChange = vi.fn();
    const { unmount } = render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: 'SV' } });
    expect(screen.getByText('+503')).toBeInTheDocument();
    unmount();

    render(<UniversalFields inputs={inputs} values={{ celular: '+50370123456' }} errors={{}} disabled={false} onChange={onChange} />);
    expect(screen.getByLabelText(/País del teléfono/i)).toHaveValue('SV');
    expect(screen.getByText('+503')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Celular/)).toHaveValue('7012 3456');
  });

  it('clears an old international number when switching its country', () => {
    const onChange = vi.fn();
    render(<UniversalFields inputs={inputs} values={{ celular: '+59899123456' }} errors={{}} disabled={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: 'SV' } });
    expect(onChange).toHaveBeenCalledWith('celular', '');
    expect(screen.getByLabelText(/País del teléfono/i)).toHaveValue('SV');
  });

  it('presents yes-or-no answers as radio buttons', () => {
    render(<UniversalFields inputs={inputs} values={{}} errors={{}} disabled={false} onChange={vi.fn()} />);

    expect(screen.getAllByRole('radio', { name: 'Sí' })).toHaveLength(2);
    expect(screen.getAllByRole('radio', { name: 'No' })).toHaveLength(2);
    expect(screen.queryByRole('combobox', { name: /¿Te corresponde algún convenio/i })).not.toBeInTheDocument();
  });

  it('shows the country flag and calling code next to the phone number', () => {
    render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={vi.fn()} />);

    expect(screen.getByLabelText(/País del teléfono/i)).toHaveValue('UY');
    expect(screen.getByRole('option', { name: /Uruguay \+598/i })).toBeInTheDocument();
  });

  it('renders the Uruguay SVG flag and calling code by default', () => {
    const { container } = render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={vi.fn()} />);

    expect(screen.getByLabelText(/País del teléfono/i)).toHaveValue('UY');
    const svg = container.querySelector('.phone-input svg');
    expect(svg).toBeInTheDocument();
    expect(svg?.tagName.toLowerCase()).toBe('svg');
    expect(screen.getByText('+598')).toBeInTheDocument();
  });

  it('updates the visible flag and calling code when country changes', () => {
    const { container } = render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: 'AR' } });

    expect(screen.getByLabelText(/País del teléfono/i)).toHaveValue('AR');
    expect(screen.getByText('+54')).toBeInTheDocument();
    const svg = container.querySelector('.phone-input svg');
    expect(svg).toBeInTheDocument();
    expect(svg?.innerHTML).toContain('338AF3');
  });

  it('updates the phone placeholder when the selected country changes', () => {
    render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: 'AR' } });

    expect(screen.getByLabelText(/^Celular/)).toHaveAttribute('placeholder', '11 1234 5678');
  });

  it('does not render a duplicate prefix over the country selector', () => {
    const { container } = render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={vi.fn()} />);

    expect(container.querySelector('.phone-prefix')).not.toBeInTheDocument();
  });
});

describe('UniversalFields stable layout, autocomplete and blur', () => {
  const identityInputs: InputDefinition[] = [
    { key: 'nombre1', label: 'Primer nombre', type: 'text', required: true, position: 1 },
    { key: 'email', label: 'Correo electrónico', type: 'email', required: true, position: 2 },
    { key: 'tipoDocumento', label: 'Tipo de documento', type: 'select', required: true, position: 3 },
    { key: 'paisEmisorDocumento', label: 'País emisor del documento', type: 'text', required: true, position: 4 },
    { key: 'documento', label: 'Número de documento', type: 'text', required: true, position: 5 },
  ];

  it('sets the issuer country to Uruguay when choosing the Uruguayan ID, and clears it when leaving it', () => {
    const onChange = vi.fn();
    const { rerender } = render(<UniversalFields inputs={identityInputs} values={{}} errors={{}} disabled={false} onChange={onChange} />);

    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    expect(onChange).toHaveBeenCalledWith('tipoDocumento', 'cedula_uruguaya');
    expect(onChange).toHaveBeenCalledWith('paisEmisorDocumento', 'Uruguay');

    onChange.mockClear();
    rerender(<UniversalFields inputs={identityInputs} values={{ tipoDocumento: 'cedula_uruguaya', paisEmisorDocumento: 'Uruguay' }} errors={{}} disabled={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'pasaporte' } });
    expect(onChange).toHaveBeenCalledWith('paisEmisorDocumento', '');
  });

  it('keeps the same fields on screen for every document type and always shows a help line', () => {
    const labelsFor = (tipoDocumento?: string) => {
      const { unmount } = render(<UniversalFields inputs={identityInputs} values={tipoDocumento ? { tipoDocumento } : {}} errors={{}} disabled={false} onChange={vi.fn()} />);
      const count = screen.getAllByRole('textbox').length + screen.getAllByRole('combobox').length;
      const hint = document.getElementById('documento-ayuda')?.textContent ?? '';
      unmount();
      return { count, hint };
    };

    const none = labelsFor(undefined);
    const cedula = labelsFor('cedula_uruguaya');
    const passport = labelsFor('pasaporte');
    const foreign = labelsFor('documento_extranjero');

    expect(new Set([none.count, cedula.count, passport.count, foreign.count]).size).toBe(1);
    for (const { hint } of [none, cedula, passport, foreign]) expect(hint.length).toBeGreaterThan(10);
    expect(passport.hint).toMatch(/pasaporte/i);
  });

  it('adds autocomplete hints and reports when a field loses focus', () => {
    const onBlurField = vi.fn();
    render(<UniversalFields inputs={identityInputs} values={{}} errors={{}} disabled={false} onChange={vi.fn()} onBlurField={onBlurField} />);

    expect(screen.getByLabelText(/Primer nombre/i)).toHaveAttribute('autocomplete', 'given-name');
    expect(screen.getByLabelText(/Correo electrónico/i)).toHaveAttribute('autocomplete', 'email');

    fireEvent.blur(screen.getByLabelText(/Primer nombre/i));
    expect(onBlurField).toHaveBeenCalledWith('nombre1');
  });

  it('marks the field as invalid for assistive technology when it has an error', () => {
    render(<UniversalFields inputs={identityInputs} values={{}} errors={{ nombre1: 'El campo Primer nombre es obligatorio.' }} disabled={false} onChange={vi.fn()} />);
    const field = screen.getByLabelText(/Primer nombre/i);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field.getAttribute('aria-describedby')).toContain('error-nombre1');
  });
});

// Números de ejemplo para pruebas: no representan datos personales de postulantes.
const internationalPhoneCases: Array<{ country: CountryCode; national: string; e164: string }> = [
  { country: 'UY', national: '099 123 456', e164: '+59899123456' },
  { country: 'SV', national: '7012 3456', e164: '+50370123456' },
  { country: 'AR', national: '11 2345 6789', e164: '+541123456789' },
  { country: 'BR', national: '11 91234 5678', e164: '+5511912345678' },
  { country: 'CL', national: '9 6123 4567', e164: '+56961234567' },
  { country: 'CO', national: '321 1234567', e164: '+573211234567' },
  { country: 'MX', national: '55 1234 5678', e164: '+525512345678' },
  { country: 'PE', national: '912 345 678', e164: '+51912345678' },
  { country: 'ES', national: '612 345 678', e164: '+34612345678' },
  { country: 'US', national: '202 555 0123', e164: '+12025550123' },
];

describe('International phone regression matrix', () => {
  it.each(internationalPhoneCases)('accepts and restores a valid number for $country', ({ country, national, e164 }) => {
    const parsed = parsePhoneNumberFromString(national, country);
    expect(parsed?.isValid()).toBe(true);
    expect(parsed?.number).toBe(e164);

    const onChange = vi.fn();
    const { unmount } = render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: country } });
    expect(screen.getByText(`+${getCountryCallingCode(country)}`)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: national } });
    expect(screen.getByLabelText(/^Celular/)).toHaveValue(national);
    fireEvent.blur(screen.getByLabelText(/^Celular/));
    expect(onChange).toHaveBeenLastCalledWith('celular', e164);
    unmount();

    render(<UniversalFields inputs={inputs} values={{ celular: e164 }} errors={{}} disabled={false} onChange={vi.fn()} />);
    expect(screen.getByLabelText(/País del teléfono/i)).toHaveValue(country);
    expect(screen.getByText(`+${getCountryCallingCode(country)}`)).toBeInTheDocument();
  });

  it.each([
    { country: 'SV' as CountryCode, national: '123', expected: 'El número no es válido para el país seleccionado.' },
    { country: 'UY' as CountryCode, national: '123', expected: 'El número no es válido para el país seleccionado.' },
  ])('rejects incomplete numbers for $country', ({ country, national, expected }) => {
    const onChange = vi.fn();
    render(<UniversalFields inputs={inputs} values={{ celular: '' }} errors={{}} disabled={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/País del teléfono/i), { target: { value: country } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: national } });
    fireEvent.blur(screen.getByLabelText(/^Celular/));
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalledWith('celular', expect.stringMatching(/^\\+/));
  });
});

describe('UniversalFields lenguas y canal (R2)', () => {
  const r2Inputs: InputDefinition[] = [
    { key: 'lenguas', label: '¿En qué lenguas extranjeras podés leer textos?', type: 'checkbox_group', required: true, stepId: 'academico', position: 1 },
    { key: 'fuente', label: '¿Cuál fue el principal medio por el que conociste esta propuesta?', type: 'select', required: true, stepId: 'declaracion', position: 2 },
    { key: 'fuenteDetalle', label: 'Detalle del canal', type: 'text', required: false, stepId: 'declaracion', position: 3 },
    { key: 'fuenteOtros', label: '¿Dónde más viste información? (opcional)', type: 'checkbox_group', required: false, stepId: 'declaracion', position: 4 },
  ];

  it('renderiza lenguas como grupo de casillas accesible con Otra inline y Ninguna excluyente', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <UniversalFields inputs={r2Inputs} values={{}} errors={{}} disabled={false} onChange={onChange} />,
    );

    const lenguasGroup = screen.getByRole('group', { name: /¿En qué lenguas extranjeras podés leer textos\?/i });
    expect(lenguasGroup).toBeInTheDocument();

    const ingles = screen.getByRole('checkbox', { name: 'Inglés' });
    const otra = screen.getByRole('checkbox', { name: 'Otra' });
    const ninguna = screen.getByRole('checkbox', { name: 'Ninguna' });
    expect(ingles).toHaveAttribute('id', 'input-lenguas');

    fireEvent.click(ingles);
    expect(onChange).toHaveBeenLastCalledWith('lenguas', 'Inglés');

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ lenguas: 'Inglés' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    fireEvent.click(otra);
    expect(onChange).toHaveBeenLastCalledWith('lenguas', 'Inglés, Otra');

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ lenguas: 'Inglés, Otra' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    const cualInput = screen.getByLabelText(/¿Cuál\?/i);
    fireEvent.change(cualInput, { target: { value: 'alemán' } });
    expect(onChange).toHaveBeenLastCalledWith('lenguas', 'Inglés, Otra: alemán');

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ lenguas: 'Inglés, Otra: alemán' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    fireEvent.click(ninguna);
    expect(onChange).toHaveBeenLastCalledWith('lenguas', 'Ninguna');

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ lenguas: 'Ninguna' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    expect(screen.queryByLabelText(/¿Cuál\?/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Portugués' }));
    expect(onChange).toHaveBeenLastCalledWith('lenguas', 'Portugués');
  });

  it('oculta Twitter en fuente, adapta fuenteDetalle según el canal y renderiza fuenteOtros sin Otro', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <UniversalFields inputs={r2Inputs} values={{ fuente: 'Web' }} errors={{}} disabled={false} onChange={onChange} />,
    );

    const fuenteSelect = screen.getByLabelText(/¿Cuál fue el principal medio por el que conociste esta propuesta\?/i);
    expect(screen.queryByRole('option', { name: /Twitter/i })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Correo de FLACSO Uruguay' })).toHaveValue('Mailing');
    expect(screen.getByRole('option', { name: 'Sitio web de FLACSO Uruguay' })).toHaveValue('Web');
    expect(screen.getByRole('option', { name: 'Recomendación de una persona' })).toHaveValue('Recomendacion');
    expect(fuenteSelect).toHaveValue('Web');
    expect(document.getElementById('input-fuenteDetalle')).not.toBeInTheDocument();

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ fuente: 'Otro' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    expect(screen.getByLabelText(/¿Cuál\?/i)).toHaveAttribute('id', 'input-fuenteDetalle');

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ fuente: 'Evento' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    expect(screen.getByLabelText(/¿Qué evento o charla\?/i)).toBeInTheDocument();

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ fuente: 'Mailing' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    expect(screen.getByLabelText(/¿Qué boletín o envío recordás\?/i)).toBeInTheDocument();

    rerender(
      <UniversalFields inputs={r2Inputs} values={{ fuente: 'Recomendacion' }} errors={{}} disabled={false} onChange={onChange} />,
    );
    const recSelect = screen.getByLabelText(/¿Quién te la recomendó\?/i);
    expect(recSelect.tagName.toLowerCase()).toBe('select');
    expect(screen.getByRole('option', { name: 'Persona egresada' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Colega o jefatura' })).toBeInTheDocument();

    const otrosGroup = screen.getByRole('group', { name: /¿Dónde más viste información\?/i });
    expect(otrosGroup).toBeInTheDocument();
    const otrosCheckboxes = Array.from(otrosGroup.querySelectorAll('input[type="checkbox"]'));
    expect(otrosCheckboxes).toHaveLength(11);
    expect(otrosCheckboxes.some((el) => (el as HTMLInputElement).value === 'Otro')).toBe(false);
  });

  it('conserva espacios y comas mientras se escribe en "¿Cuál?" y no marca casillas fijas con "Otra: alemán, Inglés"', () => {
    const ControlledHarness = () => {
      const [values, setValues] = useState<Record<string, string>>({ lenguas: 'Otra' });
      return (
        <UniversalFields
          inputs={r2Inputs}
          values={values}
          errors={{}}
          disabled={false}
          onChange={(key, value) => setValues((prev) => ({ ...prev, [key]: value }))}
        />
      );
    };

    render(<ControlledHarness />);

    const cualInput = screen.getByLabelText(/¿Cuál\?/i, { selector: '#input-lenguas-otra' }) as HTMLInputElement;
    fireEvent.change(cualInput, { target: { value: 'alemán ' } });
    expect(cualInput.value).toBe('alemán ');

    fireEvent.change(cualInput, { target: { value: 'alemán antiguo' } });
    expect(cualInput.value).toBe('alemán antiguo');

    fireEvent.change(cualInput, { target: { value: 'alemán, ' } });
    expect(cualInput.value).toBe('alemán, ');

    fireEvent.change(cualInput, { target: { value: 'alemán, Inglés' } });
    expect(cualInput.value).toBe('alemán, Inglés');
    expect(screen.getByRole('checkbox', { name: 'Inglés' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Otra' })).toBeChecked();

    fireEvent.change(cualInput, { target: { value: 'alemán, italiano  ' } });
    fireEvent.blur(cualInput);
    expect(cualInput.value).toBe('alemán, italiano');
  });
});

