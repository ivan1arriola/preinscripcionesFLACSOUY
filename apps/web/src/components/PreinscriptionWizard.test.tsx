import { describe, it, expect, vi } from 'vitest';
import * as tracking from '../api/meta-pixel.js';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PreinscriptionWizard } from './PreinscriptionWizard.js';
import { getCanonicalFormDefinition } from '@flacso/contracts';
import type { AcademicTarget, AgreementOption, FormDefinition } from '@flacso/contracts';

vi.mock('../api/meta-pixel.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/meta-pixel.js')>();
  return { ...actual, trackFormStepComplete: vi.fn(), trackFormBegin: vi.fn() };
});

const createForm = (
  target: Partial<AcademicTarget> & { id: string; kind: 'academic_offer' | 'seminar'; title: string },
  agreements: AgreementOption[] = []
): FormDefinition => {
  const fullTarget: AcademicTarget = {
    offerType: 'diploma',
    registrationOpen: true,
    configRevision: 'rev-1',
    orientations: [],
    mentions: [],
    ...target,
  };
  const result = getCanonicalFormDefinition(fullTarget, agreements);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe('PreinscriptionWizard Component', () => {
  const startWizard = () => {
    fireEvent.click(screen.getByRole('button', { name: /Comenzar preinscripción/i }));
  };

  const diplomaForm = createForm(
    {
      id: 'davia-c11',
      title: 'DAVIA Cohorte 11',
      kind: 'academic_offer',
      offerType: 'diploma',
      registrationOpen: true,
      configRevision: 'davia-rev',
      orientations: ['Educación', 'Políticas Públicas'],
      mentions: ['Tecnología Educativa'],
    },
    [{ id: 'conv-1', label: 'Convenio Colegio' }]
  );

  const seminarForm = createForm({
    id: 'sem-ia',
    title: 'Seminario IA',
    kind: 'seminar',
    offerType: 'seminar',
    registrationOpen: true,
    configRevision: 'sem-rev',
    orientations: [],
    mentions: [],
  });

  const maestriaForm = createForm({
    id: 'mae-soc',
    title: 'Maestría en Ciencias Sociales',
    kind: 'academic_offer',
    offerType: 'maestria',
    registrationOpen: true,
    configRevision: 'mae-rev',
    orientations: [],
    mentions: [],
  });

  it('validates a field as soon as it loses focus, and clears the error once it is filled', () => {
    render(<PreinscriptionWizard form={diplomaForm} onSubmit={vi.fn()} />);
    startWizard();

    const firstName = screen.getByLabelText(/Primer nombre/i);
    fireEvent.blur(firstName);
    expect(screen.getByText('El campo Primer nombre es obligatorio.')).toBeInTheDocument();
    expect(firstName).toHaveAttribute('aria-invalid', 'true');
    // Solo se marca el campo que se dejó: el resto del paso no se llena de errores.
    expect(screen.queryByText('El campo Primer apellido es obligatorio.')).not.toBeInTheDocument();

    fireEvent.change(firstName, { target: { value: 'María' } });
    fireEvent.blur(firstName);
    expect(screen.queryByText('El campo Primer nombre es obligatorio.')).not.toBeInTheDocument();
  });

  it('offers help contact and a personal data note', () => {
    render(<PreinscriptionWizard form={diplomaForm} onSubmit={vi.fn()} />);
    expect(screen.getByText(/Ley 18\.331/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'inscripciones@flacso.edu.uy' })).toHaveAttribute('href', 'mailto:inscripciones@flacso.edu.uy');
    startWizard();
    expect(screen.getByRole('link', { name: 'inscripciones@flacso.edu.uy' })).toBeInTheDocument();
  });

  it('renders progress bar with the separate orientation step and starts at step 1', () => {
    render(<PreinscriptionWizard form={diplomaForm} onSubmit={vi.fn()} />);
    startWizard();

    expect(screen.getAllByText('Datos personales y demográficos')).toHaveLength(3);
    expect(screen.getByText('Residencia y contacto')).toBeInTheDocument();
    expect(screen.getByText('Trayectoria académica')).toBeInTheDocument();
    expect(screen.getByText('Mención')).toBeInTheDocument();
    expect(screen.getByText('Documentación requerida')).toBeInTheDocument();
    expect(screen.getByText('Convenios y declaraciones')).toBeInTheDocument();

    expect(screen.getByLabelText(/Primer nombre/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Primer apellido/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Título/)).not.toBeInTheDocument();
  });

  it('blocks advance when current step required fields are missing', async () => {
    render(<PreinscriptionWizard form={diplomaForm} onSubmit={vi.fn()} />);
    startWizard();

    // Click "Siguiente →" without filling fields
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    expect(screen.getAllByText(/El campo Primer nombre es obligatorio/i).length).toBeGreaterThan(0);
    expect(tracking.trackFormStepComplete).not.toHaveBeenCalled();
    // Stays on step 1
    expect(screen.getByLabelText(/Primer nombre/i)).toBeInTheDocument();
  });

  it('advances through all 5 steps and submits on final declaration step', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    render(
      <PreinscriptionWizard
        form={diplomaForm}
        onSubmit={handleSubmit}
        onUpload={mockUpload}
      />
    );
    startWizard();

    // Step 1: Personal
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Lucía' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Méndez' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1990-05-15' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(tracking.trackFormBegin).toHaveBeenCalled();
    expect(tracking.trackFormStepComplete).toHaveBeenCalledWith(1, 'Datos personales y demográficos');

    // Step 2: Contacto
    expect(screen.getByLabelText(/País de residencia/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'lucia@example.com' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Docente' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 3: Académico
    expect(screen.getByLabelText(/Estudios cursados/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' })); // posgradoFlacso
    fireEvent.click(screen.getByRole('checkbox', { name: 'Inglés' }));
    fireEvent.change(screen.getByLabelText(/Denominación del título/i), { target: { value: 'Licenciada' } });
    const dummyFile = new File(['dummy content'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Archivo del título/i), { target: { files: [dummyFile] } });
    await waitFor(() => expect(screen.getByText('titulo.pdf')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 4: Orientación y mención
    expect(screen.queryByLabelText(/Orientación/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Mención/i), { target: { value: 'Tecnología Educativa' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 5: Documentos
    expect(screen.getByLabelText(/Documento de identidad/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Curriculum Vitae/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Carta de motivación/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Carta de motivación/i), { target: { files: [dummyFile] } });

    await waitFor(() => {
      expect(screen.getByText('identidad.pdf')).toBeInTheDocument();
      expect(screen.getByText('cv.pdf')).toBeInTheDocument();
      expect(screen.getByText('cartaMotivacion.pdf')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 6: Convenios y declaraciones
    expect(screen.getByRole('heading', { name: 'Convenios y declaraciones' })).toBeInTheDocument();
    const noRadios = screen.getAllByRole('radio', { name: 'No' });
    // tieneConvenio = No
    fireEvent.click(noRadios[0]!);
    // fuente
    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio por el que conociste esta propuesta\?/i), { target: { value: 'Web' } });
    // aceptaDifusion = Sí
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[1]!);
    // aceptaComunicaciones = Sí (consentimiento para el contacto en Mautic)
    fireEvent.click(yesRadios[2]!);

    // Verify navigating back to step 1 and then back to step 5 via progress buttons
    const step1Btn = screen.getByRole('button', { name: /Datos personales y demográficos/i });
    fireEvent.click(step1Btn);
    expect(screen.getByLabelText(/Primer nombre/i)).toHaveValue('Lucía');

    const step5Btn = screen.getByRole('button', { name: /Convenios y declaraciones/i });
    fireEvent.click(step5Btn);

    // Final submit button on step 5
    const reviewBtn = screen.getByRole('button', { name: /Revisar datos/i });
    fireEvent.click(reviewBtn);

    expect(screen.getByRole('heading', { name: /Revisión de datos antes de enviar/i })).toBeInTheDocument();
    expect(screen.getByText('Montevideo')).toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(handleSubmit).toHaveBeenCalledTimes(1);
      const [submittedValues, submittedFiles] = handleSubmit.mock.calls[0] as [Record<string, unknown>, unknown[]];
      expect(submittedValues.nombre1).toBe('Lucía');
      expect(submittedValues.orientacion).toBeUndefined();
      expect(submittedValues.ciudadResidencia).toBe('Montevideo');
      expect(submittedValues.tituloDenominacion).toBe('Licenciada');
      expect(submittedFiles).toHaveLength(4);
    });
  }, 15000);

  it('omits orientation and mention selectors when target has none (seminar)', () => {
    render(<PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} />);
    startWizard();

    // Check steps: exactly 5 canonical steps
    expect(screen.getAllByText('Datos personales y demográficos')).toHaveLength(3);
    expect(screen.getByText('Residencia y contacto')).toBeInTheDocument();
    expect(screen.getByText('Trayectoria académica')).toBeInTheDocument();
    expect(screen.getByText('Documentación requerida')).toBeInTheDocument();
    expect(screen.getByText('Convenios y declaraciones')).toBeInTheDocument();

    // Fill step 1
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Carlos' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Silva' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1985-02-10' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Varon' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Fill step 2
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Maldonado' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'carlos@example.com' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Investigador' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 3 (Trayectoria académica): verify no orientation or mention fields
    expect(screen.getByRole('heading', { name: 'Trayectoria académica' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Orientación/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Mención/i)).not.toBeInTheDocument();
  });

  it('requires two recommendation letters on maestria step 4', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    render(
      <PreinscriptionWizard
        form={maestriaForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
      />
    );
    startWizard();

    // Step 1: Personal
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'García' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1992-03-20' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 2: Contacto
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Salto' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'ana@example.com' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Investigadora' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 3: Académico
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Inglés' }));
    fireEvent.change(screen.getByLabelText(/Denominación del título/i), { target: { value: 'Licenciada en Sociología' } });
    const academicTitleFile = new File(['dummy content'], 'title.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Archivo del título/i), { target: { files: [academicTitleFile] } });
    await waitFor(() => expect(screen.getByText('titulo.pdf')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 4: Documentos - must include the two recommendation letters
    expect(screen.getByLabelText(/Primera carta de recomendación/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Segunda carta de recomendación/i)).toBeInTheDocument();

    // Trying to advance without uploading recommendation letters should fail
    const dummyFile = new File(['dummy content'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Carta de motivación/i), { target: { files: [dummyFile] } });

    await waitFor(() => {
      expect(screen.getByText('cartaMotivacion.pdf')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Errors for the two recommendation letters
    expect(screen.getAllByText(/El documento Primera carta de recomendación es obligatorio/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/El documento Segunda carta de recomendación es obligatorio/i).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText(/Primera carta de recomendación/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Segunda carta de recomendación/i), { target: { files: [dummyFile] } });
    await waitFor(() => {
      expect(screen.getAllByText('cartaRecomendacion1.pdf').length).toBeGreaterThan(0);
      expect(screen.getAllByText('cartaRecomendacion2.pdf').length).toBeGreaterThan(0);
    });

    // Should now allow advancing to Step 5
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(screen.getByRole('heading', { name: 'Convenios y declaraciones' })).toBeInTheDocument();
  });

  it('allows checking "No poseo actualmente título" to skip degree denomination and file', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    render(<PreinscriptionWizard form={diplomaForm} onSubmit={vi.fn()} onUpload={mockUpload} />);
    startWizard();

    // Step 1: Personal
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Elena' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Pérez' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1991-04-12' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 2: Contacto
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'elena@example.com' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Gestora' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 3: Académico
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Terciario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ninguna' }));
    const noTituloCheckbox = screen.getByLabelText(/No poseo actualmente título/i);
    fireEvent.click(noTituloCheckbox);
    expect(screen.queryByLabelText(/Denominación del título/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Archivo del título/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 4: Orientación y mención
    expect(screen.queryByLabelText(/Orientación/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 5: Documentos
    const dummyFile = new File(['dummy content'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Carta de motivación/i), { target: { files: [dummyFile] } });

    await waitFor(() => {
      expect(screen.getByText('cartaMotivacion.pdf')).toBeInTheDocument();
    });

    // Advancing should succeed without degree fields
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(screen.getByRole('heading', { name: 'Convenios y declaraciones' })).toBeInTheDocument();
  });

  it('validates conditional rules in the browser (convenio, posgrado, genero, paisEmisor)', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    render(<PreinscriptionWizard form={diplomaForm} onSubmit={vi.fn()} onUpload={mockUpload} />);
    startWizard();

    // Step 1: select genero = Otra and tipoDocumento = pasaporte
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Taylor' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1995-07-20' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'pasaporte' } });
    fireEvent.change(screen.getByLabelText(/Número de documento/i), { target: { value: 'PAS123' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Otra' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Argentina' } });

    // Click siguiente without specifying generoOtra and paisEmisorDocumento
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    expect(screen.getAllByText(/Debe especificar su identidad de género/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Debe especificar el país emisor del documento/i).length).toBeGreaterThan(0);

    // Fill them and advance
    fireEvent.change(screen.getByLabelText(/Especifique su identidad de género/i), { target: { value: 'No binarie' } });
    fireEvent.change(screen.getByLabelText(/País emisor del documento/i), { target: { value: 'Argentina' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 2: Contacto
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Argentina' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Buenos Aires' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '1112345678' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'sam@example.com' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Investigadore' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 3: Académico - select posgradoFlacso = Si
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Sí' })); // posgradoFlacso

    // Click siguiente without specifying posgradoCual
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(screen.getAllByText(/Debe especificar qué posgrado cursó en FLACSO/i).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText(/¿Cuál posgrado\?/i), { target: { value: 'Diploma en Género' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Inglés' }));
    fireEvent.change(screen.getByLabelText(/Denominación del título/i), { target: { value: 'Licenciatura' } });
    const academicFile = new File(['dummy content'], 'title.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Archivo del título/i), { target: { files: [academicFile] } });
    await waitFor(() => expect(screen.getByText('titulo.pdf')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 4: Orientación y mención
    expect(screen.queryByLabelText(/Orientación/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 5: Documentos
    const dummyFile = new File(['dummy content'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Carta de motivación/i), { target: { files: [dummyFile] } });

    await waitFor(() => {
      expect(screen.getByText('cartaMotivacion.pdf')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 5: Declaraciones - select tieneConvenio = Si
    expect(screen.getByRole('heading', { name: 'Convenios y declaraciones' })).toBeInTheDocument();
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[0]!); // tieneConvenio = Si
    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio por el que conociste esta propuesta\?/i), { target: { value: 'Web' } });
    fireEvent.click(yesRadios[1]!); // aceptaDifusion = Si

    // Click submit without selecting agreement
    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    expect(screen.getAllByText(/Debe seleccionar el convenio correspondiente/i).length).toBeGreaterThan(0);
  });

  it('renders final submit button with institutional blue palette, wizard-submit-action class and no green classes', () => {
    const singleStepForm: FormDefinition = {
      ...diplomaForm,
      steps: [{ id: 'declaracion', title: 'Declaración', description: '', order: 1 }],
      inputs: [],
      documents: [],
    };
    const { rerender } = render(<PreinscriptionWizard form={singleStepForm} onSubmit={vi.fn()} isSubmitting={false} />);
    startWizard();
    const submitBtn = screen.getByRole('button', { name: /Revisar datos/i });
    expect(submitBtn).toBeInTheDocument();
    expect(submitBtn).toHaveClass('wizard-submit-action');
    expect(submitBtn.className).not.toMatch(/green/i);
    expect(submitBtn).not.toBeDisabled();

    rerender(<PreinscriptionWizard form={singleStepForm} onSubmit={vi.fn()} isSubmitting={true} />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Revisar datos/i })).not.toBeInTheDocument();
  });

  it('navigates to data review screen, shows summary with sections and handles loading overlay during submission', async () => {
    let resolveSubmit!: () => void;
    const submitPromise = new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    });
    const handleSubmit = vi.fn().mockImplementation(() => submitPromise);

    const testForm: FormDefinition = {
      ...diplomaForm,
      steps: [
        { id: 'contacto', title: 'Residencia y contacto', order: 1 },
        { id: 'declaracion', title: 'Convenios y declaraciones', order: 2 },
      ],
      inputs: [
        { key: 'ciudadResidencia', label: 'Ciudad de residencia', type: 'text', required: true, stepId: 'contacto' },
        { key: 'tieneConvenio', label: '¿Te corresponde algún convenio?', type: 'select', required: true, stepId: 'declaracion' },
        { key: 'fuente', label: '¿Cómo conociste esta propuesta?', type: 'select', required: true, stepId: 'declaracion' },
        { key: 'aceptaDifusion', label: '¿Autorizás la difusión de imagen por parte de FLACSO Uruguay?', type: 'select', required: true, stepId: 'declaracion' },
      ],
      documents: [],
    };

    const { rerender } = render(<PreinscriptionWizard form={testForm} onSubmit={handleSubmit} isSubmitting={false} />);
    startWizard();

    // Step 1: contacto
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 2: declaracion
    const noRadios = screen.getAllByRole('radio', { name: 'No' });
    fireEvent.click(noRadios[0]!); // tieneConvenio = No
    fireEvent.change(screen.getByLabelText(/¿Cómo conociste esta propuesta\?/i), { target: { value: 'Web' } });
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[1]!); // aceptaDifusion = Sí

    // Click Revisar datos
    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));

    // Check review screen
    expect(screen.getByRole('heading', { name: /Revisión de datos antes de enviar/i })).toBeInTheDocument();
    expect(screen.getByText('Montevideo')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i });
    expect(confirmBtn).toBeInTheDocument();

    // Click confirm with pending submission
    fireEvent.click(confirmBtn);
    expect(handleSubmit).toHaveBeenCalledTimes(1);

    // While submitting, rerender with isSubmitting = true
    rerender(<PreinscriptionWizard form={testForm} onSubmit={handleSubmit} isSubmitting={true} />);

    const loadingScreen = screen.getByRole('status');
    expect(loadingScreen).toBeInTheDocument();
    expect(loadingScreen).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByRole('heading', { name: /Revisión de datos antes de enviar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Confirmar y enviar preinscripción/i })).not.toBeInTheDocument();
    expect(screen.getByText('Enviando tu preinscripción…')).toBeInTheDocument();
    expect(screen.getByText(/Guardando tus datos y documentación en FLACSO Uruguay/i)).toBeInTheDocument();

    // Finish submission
    resolveSubmit();
  });

  const advanceSeminarToDocumentsStep = () => {
    startWizard();

    // Step 1: Personal (first step keeps is-first-step on disabled Back button)
    const firstStepBackButton = screen.getByRole('button', { name: /Atrás/i });
    expect(firstStepBackButton).toBeDisabled();
    expect(firstStepBackButton).toHaveClass('is-first-step');

    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Lucía' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Méndez' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1990-05-15' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 2: Contacto
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'lucia@example.test' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Docente' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 3: Académico (skip titulo to reach documentos quickly)
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ninguna' }));
    fireEvent.click(screen.getByLabelText(/No poseo actualmente título/i));
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
  };

  it('blocks navigation and step jumping while a second file upload is in progress and unlocks once it finishes', async () => {
    let resolveSecondCv!: (token: { token: string; fieldKey: string; originalName: string; size: number; mimeType: string }) => void;
    const secondCvPromise = new Promise<{ token: string; fieldKey: string; originalName: string; size: number; mimeType: string }>((resolve) => {
      resolveSecondCv = resolve;
    });

    const mockUpload = vi.fn().mockImplementation((fieldKey: string, file: File) => {
      if (fieldKey === 'cv' && file.name === 'cv-2.pdf') {
        return secondCvPromise;
      }
      return Promise.resolve({
        token: `token-${fieldKey}-${file.name}`,
        fieldKey,
        originalName: file.name,
        size: file.size || 1024,
        mimeType: 'application/pdf',
      });
    });

    render(<PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} />);
    advanceSeminarToDocumentsStep();

    // Step 4: Documentos - upload required files first so step validation passes
    const identidadFile = new File(['id'], 'identidad.pdf', { type: 'application/pdf' });
    const cvFile1 = new File(['cv1'], 'cv-1.pdf', { type: 'application/pdf' });
    const cvFile2 = new File(['cv2'], 'cv-2.pdf', { type: 'application/pdf' });

    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [identidadFile] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [cvFile1] } });

    await waitFor(() => {
      expect(screen.getByText('identidad.pdf')).toBeInTheDocument();
      expect(screen.getByText('cv-1.pdf')).toBeInTheDocument();
    });

    // Trigger second pending upload on CV while step is already valid
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [cvFile2] } });

    const nextButton = screen.getByRole('button', { name: /Siguiente/i });
    const backButton = screen.getByRole('button', { name: /Atrás/i });
    const step1Button = screen.getByRole('button', { name: /Datos personales y demográficos/i });
    const step2Button = screen.getByRole('button', { name: /Residencia y contacto/i });
    const step3Button = screen.getByRole('button', { name: /Trayectoria académica/i });

    expect(nextButton).toBeDisabled();
    expect(backButton).toBeDisabled();
    expect(backButton).not.toHaveClass('is-first-step');
    expect(step1Button).toBeDisabled();
    expect(step2Button).toBeDisabled();
    expect(step3Button).toBeDisabled();

    const uploadNotice = screen.getByText('Subiendo 1 archivo. Esperá a que termine antes de continuar.');
    expect(uploadNotice).toBeInTheDocument();
    expect(uploadNotice).toHaveAttribute('role', 'status');

    // Resolve the second CV upload
    resolveSecondCv({
      token: 'token-cv-2',
      fieldKey: 'cv',
      originalName: 'cv-2.pdf',
      size: 2048,
      mimeType: 'application/pdf',
    });

    await waitFor(() => {
      expect(screen.getByText('cv-2.pdf')).toBeInTheDocument();
    });

    expect(nextButton).toBeEnabled();
    expect(backButton).toBeEnabled();
    expect(step1Button).toBeEnabled();
    expect(step2Button).toBeEnabled();
    expect(step3Button).toBeEnabled();
    expect(screen.queryByText(/Subiendo 1 archivo/i)).not.toBeInTheDocument();

    fireEvent.click(nextButton);
    expect(screen.getByRole('heading', { name: 'Convenios y declaraciones' })).toBeInTheDocument();
  });

  it('keeps navigation blocked across concurrent uploads until every upload finishes', async () => {
    let resolveIdentidad!: (token: { token: string; fieldKey: string; originalName: string; size: number; mimeType: string }) => void;
    let resolveCv!: (token: { token: string; fieldKey: string; originalName: string; size: number; mimeType: string }) => void;

    const mockUpload = vi.fn().mockImplementation((fieldKey: string) => {
      if (fieldKey === 'identidad') {
        return new Promise((resolve) => {
          resolveIdentidad = resolve;
        });
      }
      return new Promise((resolve) => {
        resolveCv = resolve;
      });
    });

    render(<PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} />);
    advanceSeminarToDocumentsStep();

    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), {
      target: { files: [new File(['id'], 'identidad-a.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), {
      target: { files: [new File(['cv'], 'cv-a.pdf', { type: 'application/pdf' })] },
    });

    expect(screen.getByText('Subiendo 2 archivos. Esperá a que terminen antes de continuar.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Siguiente/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Atrás/i })).toBeDisabled();

    // First upload finishes; second is still in flight
    resolveIdentidad({
      token: 'tok-id-a',
      fieldKey: 'identidad',
      originalName: 'identidad-a.pdf',
      size: 1024,
      mimeType: 'application/pdf',
    });

    await waitFor(() => {
      expect(screen.getByText('identidad-a.pdf')).toBeInTheDocument();
    });

    expect(screen.getByText('Subiendo 1 archivo. Esperá a que termine antes de continuar.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Siguiente/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Atrás/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Datos personales y demográficos/i })).toBeDisabled();

    // Second upload finishes
    resolveCv({
      token: 'tok-cv-a',
      fieldKey: 'cv',
      originalName: 'cv-a.pdf',
      size: 1024,
      mimeType: 'application/pdf',
    });

    await waitFor(() => {
      expect(screen.getByText('cv-a.pdf')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Siguiente/i })).toBeEnabled();
    });

    expect(screen.queryByText(/Subiendo \d+ archivo/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Atrás/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Datos personales y demográficos/i })).toBeEnabled();
  });

  it('unlocks navigation when an upload rejects so the applicant is not trapped', async () => {
    let rejectUpload!: (err: Error) => void;
    const mockUpload = vi.fn().mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectUpload = reject;
        })
    );

    render(<PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} />);
    advanceSeminarToDocumentsStep();

    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), {
      target: { files: [new File(['id'], 'identidad-fail.pdf', { type: 'application/pdf' })] },
    });

    expect(screen.getByRole('button', { name: /Siguiente/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Atrás/i })).toBeDisabled();
    expect(screen.getByText('Subiendo 1 archivo. Esperá a que termine antes de continuar.')).toBeInTheDocument();

    rejectUpload(new Error('Fallo de red'));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Siguiente/i })).toBeEnabled();
    });

    expect(screen.getByRole('button', { name: /Atrás/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Datos personales y demográficos/i })).toBeEnabled();
    expect(screen.queryByText(/Subiendo 1 archivo/i)).not.toBeInTheDocument();
  });

  it('ignores form submit while an upload is active on an intermediate or final step', async () => {
    let resolveIntermediate!: (token: { token: string; fieldKey: string; originalName: string; size: number; mimeType: string }) => void;
    const mockIntermediateUpload = vi.fn().mockImplementation((fieldKey: string, file: File) => {
      if (fieldKey === 'cv' && file.name === 'cv-pending.pdf') {
        return new Promise((resolve) => {
          resolveIntermediate = resolve;
        });
      }
      return Promise.resolve({
        token: `tok-${fieldKey}-${file.name}`,
        fieldKey,
        originalName: file.name,
        size: 1024,
        mimeType: 'application/pdf',
      });
    });

    const intermediateRender = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockIntermediateUpload} />
    );
    advanceSeminarToDocumentsStep();

    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), {
      target: { files: [new File(['id'], 'id-ok.pdf', { type: 'application/pdf' })] },
    });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), {
      target: { files: [new File(['cv1'], 'cv-ok.pdf', { type: 'application/pdf' })] },
    });

    await waitFor(() => {
      expect(screen.getByText('cv-ok.pdf')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), {
      target: { files: [new File(['cv2'], 'cv-pending.pdf', { type: 'application/pdf' })] },
    });

    const intermediateForm = intermediateRender.container.querySelector('form')!;
    fireEvent.submit(intermediateForm);
    expect(screen.queryByRole('heading', { name: 'Convenios y declaraciones' })).not.toBeInTheDocument();

    resolveIntermediate({
      token: 'tok-cv-pending',
      fieldKey: 'cv',
      originalName: 'cv-pending.pdf',
      size: 1024,
      mimeType: 'application/pdf',
    });
    await waitFor(() => {
      expect(screen.getByText('cv-pending.pdf')).toBeInTheDocument();
    });
    intermediateRender.unmount();

    let resolveUpload!: (token: { token: string; fieldKey: string; originalName: string; size: number; mimeType: string }) => void;
    const mockUpload = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        })
    );
    const handleSubmit = vi.fn().mockResolvedValue(undefined);

    const finalDocsForm: FormDefinition = {
      ...seminarForm,
      steps: [{ id: 'documentos', title: 'Documentación requerida', order: 1 }],
      inputs: [],
      documents: [
        {
          key: 'identidad',
          label: 'Documento de identidad',
          required: false,
          canDefer: false,
          maxFiles: 2,
          maxBytes: 10 * 1024 * 1024,
          acceptedMimeTypes: ['application/pdf'],
          stepId: 'documentos',
          position: 1,
        },
      ],
    };

    const { container } = render(
      <PreinscriptionWizard form={finalDocsForm} onSubmit={handleSubmit} onUpload={mockUpload} />
    );
    startWizard();

    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), {
      target: { files: [new File(['id'], 'identidad-final.pdf', { type: 'application/pdf' })] },
    });

    const reviewButton = screen.getByRole('button', { name: /Revisar datos/i });
    expect(reviewButton).toBeDisabled();

    // Direct form submit attempt while upload is active must be ignored
    const formEl = container.querySelector('form')!;
    fireEvent.submit(formEl);

    expect(screen.queryByRole('heading', { name: /Revisión de datos antes de enviar/i })).not.toBeInTheDocument();
    expect(handleSubmit).not.toHaveBeenCalled();

    // Finish upload, then submit/confirm works
    resolveUpload({
      token: 'tok-id-final',
      fieldKey: 'identidad',
      originalName: 'identidad-final.pdf',
      size: 1024,
      mimeType: 'application/pdf',
    });

    await waitFor(() => {
      expect(screen.getByText('identidad-final.pdf')).toBeInTheDocument();
    });

    expect(reviewButton).toBeEnabled();
    fireEvent.submit(formEl);

    expect(screen.getByRole('heading', { name: /Revisión de datos antes de enviar/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i }));

    await waitFor(() => {
      expect(handleSubmit).toHaveBeenCalledTimes(1);
    });
  });

  const advanceSeminarToReviewScreen = async () => {
    advanceSeminarToDocumentsStep();

    const dummyFile = new File(['dummy content'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyFile] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyFile] } });

    await waitFor(() => {
      expect(screen.getByText('identidad.pdf')).toBeInTheDocument();
      expect(screen.getByText('cv.pdf')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    expect(screen.getByRole('heading', { name: 'Convenios y declaraciones' })).toBeInTheDocument();
    const noRadios = screen.getAllByRole('radio', { name: 'No' });
    fireEvent.click(noRadios[0]!);
    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio por el que conociste esta propuesta\?/i), { target: { value: 'Web' } });
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[1]!);
    fireEvent.click(yesRadios[2]!);

    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    expect(screen.getByRole('heading', { name: /Revisión de datos antes de enviar/i })).toBeInTheDocument();
  };

  it('returns to the error step showing FormErrorSummary and clears field server error on edit', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    const { rerender } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} serverErrors={{}} />
    );
    await advanceSeminarToReviewScreen();

    rerender(
      <PreinscriptionWizard
        form={seminarForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{ email: ['El correo ya existe en el sistema.'] }}
      />
    );

    expect(screen.getByRole('heading', { name: 'Residencia y contacto' })).toBeInTheDocument();
    const summaryAlert = screen.getByRole('alert');
    expect(summaryAlert).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'El correo ya existe en el sistema.' })).toBeInTheDocument();
    expect(screen.getAllByText('El correo ya existe en el sistema.')).toHaveLength(2);

    const emailInput = screen.getByLabelText(/Correo electrónico/i);
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(emailInput, { target: { value: 'lucia.nueva@example.test' } });

    expect(screen.queryByText('El correo ya existe en el sistema.')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();
    expect(emailInput).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('shows document server error in FormErrorSummary and clears it when re-uploading the file', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string, file: File) =>
      Promise.resolve({
        token: `token-${fieldKey}-${file.name}`,
        fieldKey,
        originalName: file.name === 'doc.pdf' ? `${fieldKey}.pdf` : file.name,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    const { rerender } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} serverErrors={{}} />
    );
    await advanceSeminarToReviewScreen();

    rerender(
      <PreinscriptionWizard
        form={seminarForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{ identidad: ['El documento venció, volvé a subirlo.'] }}
      />
    );

    expect(screen.getByRole('heading', { name: 'Documentación requerida' })).toBeInTheDocument();
    expect(screen.getByRole('alert', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'El documento venció, volvé a subirlo.' })).toBeInTheDocument();

    const newIdentityFile = new File(['new id'], 'identidad-renovada.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [newIdentityFile] } });

    await waitFor(() => {
      expect(screen.getByText('identidad-renovada.pdf')).toBeInTheDocument();
    });

    expect(screen.queryByText('El documento venció, volvé a subirlo.')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();
  });

  it('shows per-step server errors across multiple steps and clears each one as corrected', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string, file: File) =>
      Promise.resolve({
        token: `token-${fieldKey}-${file.name}`,
        fieldKey,
        originalName: file.name === 'doc.pdf' ? `${fieldKey}.pdf` : file.name,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    const { rerender } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} serverErrors={{}} />
    );
    await advanceSeminarToReviewScreen();

    rerender(
      <PreinscriptionWizard
        form={seminarForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{
          email: ['Correo inválido'],
          identidad: ['Documento ilegible'],
        }}
      />
    );

    // Returns to earliest error step (Residencia y contacto) and shows only email in FormErrorSummary
    expect(screen.getByRole('heading', { name: 'Residencia y contacto' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Correo inválido' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Documento ilegible' })).not.toBeInTheDocument();

    // Fix email
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'lucia.corregido@example.test' } });
    expect(screen.queryByText('Correo inválido')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();

    // Advance to Trayectoria académica (no server error here)
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(screen.getByRole('heading', { name: 'Trayectoria académica' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();

    // Advance to Documentación requerida (shows identidad server error in FormErrorSummary)
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(screen.getByRole('heading', { name: 'Documentación requerida' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Documento ilegible' })).toBeInTheDocument();

    // Re-upload identidad to clear its server error
    const updatedIdentity = new File(['updated'], 'identidad-legible.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [updatedIdentity] } });

    await waitFor(() => {
      expect(screen.getByText('identidad-legible.pdf')).toBeInTheDocument();
    });

    expect(screen.queryByText('Documento ilegible')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();
  });

  it('re-displays server error on the same field when a new serverErrors object arrives after clearing', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    const { rerender } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} serverErrors={{}} />
    );
    await advanceSeminarToReviewScreen();

    rerender(
      <PreinscriptionWizard
        form={seminarForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{ email: ['El correo ya existe en el sistema.'] }}
      />
    );

    const emailInput = screen.getByLabelText(/Correo electrónico/i);
    fireEvent.change(emailInput, { target: { value: 'lucia.v2@example.test' } });
    expect(screen.queryByText('El correo ya existe en el sistema.')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();

    // New server rejection arrives for the same field
    rerender(
      <PreinscriptionWizard
        form={seminarForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{ email: ['Otro rechazo del servidor.'] }}
      />
    );

    expect(screen.getByRole('heading', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Otro rechazo del servidor.' })).toBeInTheDocument();
    expect(screen.getAllByText('Otro rechazo del servidor.')).toHaveLength(2);
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
  });

  it('clears title and deferred document server errors when declaring deferment', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    const deferForm: FormDefinition = {
      ...maestriaForm,
      documents: (maestriaForm.documents ?? []).map((doc) =>
        doc.key === 'cartaRecomendacion1'
          ? {
              ...doc,
              alternative: {
                kind: 'defer',
                valueKey: 'cartaRecomendacion1Pendiente',
                activeValue: 'Si',
                label: 'Adjuntar posteriormente',
              },
            }
          : doc
      ),
    };

    const { rerender } = render(
      <PreinscriptionWizard form={deferForm} onSubmit={vi.fn()} onUpload={mockUpload} serverErrors={{}} />
    );
    startWizard();

    // Step 1: Personal
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'García' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1992-03-20' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 2: Contacto
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Salto' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'ana@example.test' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Investigadora' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Step 3: Académico - server error on titulo and tituloDenominacion while already on step
    rerender(
      <PreinscriptionWizard
        form={deferForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{ titulo: ['Título inválido'], tituloDenominacion: ['Denominación inválida'] }}
      />
    );

    expect(screen.getByRole('heading', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Título inválido' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Denominación inválida' })).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/No poseo actualmente título/i));
    expect(screen.queryByText('Título inválido')).not.toBeInTheDocument();
    expect(screen.queryByText('Denominación inválida')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();

    // Advance to Step 4: Documentos and test deferring recommendation letter
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Inglés' }));
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    rerender(
      <PreinscriptionWizard
        form={deferForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{ cartaRecomendacion1: ['Carta ilegible'] }}
      />
    );

    expect(screen.getByRole('heading', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Carta ilegible' })).toBeInTheDocument();

    const deferRadios = screen.getAllByRole('radio', { name: /Adjuntar posteriormente/i });
    fireEvent.click(deferRadios[0]!);

    await waitFor(() => {
      expect(screen.queryByText('Carta ilegible')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();
    });
  });

  it('does not leak tituloDenominacion server error into earlier steps when present with email error', async () => {
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    const { rerender } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} onUpload={mockUpload} serverErrors={{}} />
    );
    await advanceSeminarToReviewScreen();

    rerender(
      <PreinscriptionWizard
        form={seminarForm}
        onSubmit={vi.fn()}
        onUpload={mockUpload}
        serverErrors={{
          email: ['Correo inválido'],
          tituloDenominacion: ['Título inválido'],
        }}
      />
    );

    expect(screen.getByRole('heading', { name: 'Residencia y contacto' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Correo inválido' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Título inválido' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'lucia.ok@example.test' } });
    expect(screen.queryByText('Correo inválido')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Revisá estos campos antes de continuar' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(screen.getByRole('heading', { name: 'Trayectoria académica' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Revisá estos campos antes de continuar' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Título inválido' })).toBeInTheDocument();
  });

  it('shows closed notice on start card when registrationOpen is false and prevents starting', () => {
    render(<PreinscriptionWizard form={{ ...diplomaForm, registrationOpen: false }} onSubmit={vi.fn()} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Preinscripción cerrada');
    expect(alert).toHaveTextContent(
      'Las preinscripciones para esta propuesta no se encuentran abiertas en este momento.'
    );

    const startButton = screen.getByRole('button', { name: /Comenzar preinscripción/i });
    expect(startButton).toBeDisabled();
    fireEvent.click(startButton);
    expect(screen.queryByText('Datos personales y demográficos')).not.toBeInTheDocument();
  });

  it('does not show closed notice on start card when registrationOpen is true', () => {
    render(<PreinscriptionWizard form={diplomaForm} onSubmit={vi.fn()} />);

    expect(screen.queryByText(/Preinscripción cerrada/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Comenzar preinscripción/i })).toBeEnabled();
  });

  it('shows closed notice and blocks form submission when registrationOpen becomes false mid-wizard', () => {
    const { container, rerender } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={vi.fn()} />
    );
    startWizard();

    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Lucía' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Méndez' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1990-05-15' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });

    rerender(<PreinscriptionWizard form={{ ...seminarForm, registrationOpen: false }} onSubmit={vi.fn()} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Preinscripción cerrada');
    expect(screen.getByRole('button', { name: /Siguiente/i })).toBeDisabled();

    fireEvent.submit(container.querySelector('form')!);
    expect(screen.queryByRole('heading', { name: 'Residencia y contacto' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Datos personales y demográficos' })).toBeInTheDocument();
  });

  it('shows closed notice and prevents confirmation on review screen when registrationOpen becomes false', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    const { rerender } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={handleSubmit} onUpload={mockUpload} serverErrors={{}} />
    );
    await advanceSeminarToReviewScreen();

    rerender(
      <PreinscriptionWizard
        form={{ ...seminarForm, registrationOpen: false }}
        onSubmit={handleSubmit}
        onUpload={mockUpload}
        serverErrors={{}}
      />
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Preinscripción cerrada');

    const confirmButton = screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i });
    expect(confirmButton).toBeDisabled();
    fireEvent.click(confirmButton);
    expect(handleSubmit).not.toHaveBeenCalled();
  });

  it('portada maestría: muestra ayudas por documento, 5 pasos y frase de lenguas', () => {
    render(<PreinscriptionWizard form={maestriaForm} onSubmit={vi.fn()} />);

    expect(screen.getByText('Documento de identidad vigente.')).toBeInTheDocument();
    expect(screen.getByText(/Subí la copia legalizada por la oficina competente/i)).toBeInTheDocument();
    expect(screen.getByText('Entrevista de admisión con la Coordinación Académica.')).toBeInTheDocument();
    expect(screen.getByText('Se requiere comprender textos en inglés u otra lengua extranjera.')).toBeInTheDocument();
  });

  it.each([
    ['diploma', diplomaForm],
    ['seminar', seminarForm],
  ])('portada %s: no muestra pasos de maestría, frase de lenguas ni legalización', (_label, formVariant) => {
    render(<PreinscriptionWizard form={formVariant} onSubmit={vi.fn()} />);

    expect(screen.getByText('Documento de identidad vigente.')).toBeInTheDocument();
    expect(screen.queryByText(/legalizada/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Entrevista de admisión/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/lengua extranjera/i)).not.toBeInTheDocument();
  });

  it('R2: exige lenguas (y especificación de Otra), limpia fuenteDetalle al cambiar fuente y muestra etiquetas en el resumen', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      })
    );

    render(<PreinscriptionWizard form={seminarForm} onSubmit={handleSubmit} onUpload={mockUpload} />);
    startWizard();

    // Paso 1
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Sofía' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Ríos' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1993-06-15' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 2
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'sofia@example.test' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Docente' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 3: intenta avanzar sin lenguas
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByLabelText(/No poseo actualmente título/i));
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    expect(screen.getAllByText(/¿En qué lenguas extranjeras podés leer textos\? es obligatorio/i).length).toBeGreaterThan(0);

    // Marca Otra sin texto y verifica bloqueo
    fireEvent.click(screen.getByRole('checkbox', { name: 'Otra' }));
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));
    expect(screen.getAllByText(/Indicá cuál otra lengua/i).length).toBeGreaterThan(0);

    // Completa Inglés + Otra: alemán y avanza
    fireEvent.click(screen.getByRole('checkbox', { name: 'Inglés' }));
    fireEvent.change(screen.getByLabelText(/¿Cuál\?/i, { selector: '#input-lenguas-otra' }), { target: { value: 'alemán' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 4: Documentos
    const dummyPdf = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyPdf] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyPdf] } });
    await waitFor(() => {
      expect(screen.getByText('identidad.pdf')).toBeInTheDocument();
      expect(screen.getByText('cv.pdf')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 5: Declaración
    const noRadios = screen.getAllByRole('radio', { name: 'No' });
    fireEvent.click(noRadios[0]!);
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[1]!);
    fireEvent.click(yesRadios[2]!);

    const fuenteSelect = screen.getByLabelText(/¿Cuál fue el principal medio por el que conociste esta propuesta\?/i);
    fireEvent.change(fuenteSelect, { target: { value: 'Otro' } });
    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    expect(screen.getAllByText(/Indicá cuál fue el medio/i).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText(/¿Cuál\?/i, { selector: '#input-fuenteDetalle' }), { target: { value: 'Feria educativa' } });
    // Cambiar a Evento limpia el detalle previo
    fireEvent.change(fuenteSelect, { target: { value: 'Evento' } });
    expect(screen.getByLabelText(/¿Qué evento o charla\?/i)).toHaveValue('');

    // Cambiar a Mailing y seleccionar otros canales
    fireEvent.change(fuenteSelect, { target: { value: 'Mailing' } });
    fireEvent.change(screen.getByLabelText(/¿Qué boletín o envío recordás\?/i), { target: { value: 'Boletín de junio' } });
    const otrosGroup = screen.getByRole('group', { name: /¿Dónde más viste información\?/i });
    fireEvent.click(otrosGroup.querySelector('input[value="Web"]')!);
    fireEvent.click(otrosGroup.querySelector('input[value="Recomendacion"]')!);

    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    expect(screen.getByRole('heading', { name: /Revisión de datos antes de enviar/i })).toBeInTheDocument();
    expect(screen.getByText('Inglés, Otra: alemán')).toBeInTheDocument();
    expect(screen.getByText('Correo de FLACSO Uruguay')).toBeInTheDocument();
    expect(screen.getByText('Boletín de junio')).toBeInTheDocument();
    expect(screen.getByText('Sitio web de FLACSO Uruguay, Recomendación de una persona')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i }));
    await waitFor(() => {
      expect(handleSubmit).toHaveBeenCalledTimes(1);
    });
    const [submittedValues] = handleSubmit.mock.calls[0] as [Record<string, string>, unknown[]];
    expect(submittedValues.lenguas).toBe('Inglés, Otra: alemán');
    expect(submittedValues.fuente).toBe('Mailing');
    expect(submittedValues.fuenteDetalle).toBe('Boletín de junio');
    expect(submittedValues.fuenteOtros).toBe('Web, Recomendacion');
  });

  it('R3: renderiza apoyosAccesibilidad como textarea ancho completo en declaracion, opcional, visible en resumen', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      }),
    );

    const { container } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={handleSubmit} onUpload={mockUpload} />,
    );
    startWizard();

    // Paso 1
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Sofía' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Ríos' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1993-06-15' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 2
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    fireEvent.change(screen.getByLabelText(/^Celular/), { target: { value: '099 123 456' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'sofia@example.test' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Docente' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 3
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ninguna' }));
    fireEvent.click(screen.getByLabelText(/No poseo actualmente título/i));
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 4: Documentos
    const dummyPdf = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyPdf] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyPdf] } });
    await waitFor(() => {
      expect(screen.getByText('identidad.pdf')).toBeInTheDocument();
      expect(screen.getByText('cv.pdf')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 5: Declaración (apoyosAccesibilidad es textarea ancho completo y opcional)
    const accTextarea = screen.getByLabelText(
      /¿Necesitás algún apoyo de accesibilidad para la entrevista o la cursada\? \(opcional\)/i,
    );
    expect(accTextarea.tagName.toLowerCase()).toBe('textarea');
    expect(accTextarea.closest('.field-group')).toHaveClass('field-group--wide');
    expect(container.querySelector('#input-apoyosAccesibilidad')).toBe(accTextarea);

    const noRadios = screen.getAllByRole('radio', { name: 'No' });
    fireEvent.click(noRadios[0]!);
    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio por el que conociste esta propuesta\?/i), {
      target: { value: 'Web' },
    });
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[1]!);
    fireEvent.click(yesRadios[2]!);

    // Vacío no bloquea enviar
    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    expect(screen.getByRole('heading', { name: /Revisión de datos antes de enviar/i })).toBeInTheDocument();

    // Volver al paso de declaración, completar apoyosAccesibilidad y verificar resumen y envío
    const modifyButtons = screen.getAllByRole('button', { name: 'Modificar' });
    fireEvent.click(modifyButtons[modifyButtons.length - 1]!);
    fireEvent.change(
      screen.getByLabelText(/¿Necesitás algún apoyo de accesibilidad para la entrevista o la cursada\? \(opcional\)/i),
      { target: { value: 'Subtítulos en vivo durante la entrevista' } },
    );
    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    expect(screen.getByText('Subtítulos en vivo durante la entrevista')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i }));
    await waitFor(() => {
      expect(handleSubmit).toHaveBeenCalledTimes(1);
    });
    const [submittedValues] = handleSubmit.mock.calls[0] as [Record<string, string>, unknown[]];
    expect(submittedValues.apoyosAccesibilidad).toBe('Subtítulos en vivo durante la entrevista');
  });

  it('normaliza el celular al presionar Enter sobre #input-celular sin blur antes de enviar', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);
    const mockUpload = vi.fn().mockImplementation((fieldKey: string) =>
      Promise.resolve({
        token: `token-${fieldKey}`,
        fieldKey,
        originalName: `${fieldKey}.pdf`,
        size: 1024,
        mimeType: 'application/pdf',
      }),
    );

    const { container } = render(
      <PreinscriptionWizard form={seminarForm} onSubmit={handleSubmit} onUpload={mockUpload} />,
    );
    startWizard();

    // Paso 1: Personal
    fireEvent.change(screen.getByLabelText(/Primer nombre/i), { target: { value: 'Lucía' } });
    fireEvent.change(screen.getByLabelText(/Primer apellido/i), { target: { value: 'Méndez' } });
    fireEvent.change(screen.getByLabelText(/Fecha de nacimiento/i), { target: { value: '1990-05-15' } });
    fireEvent.change(screen.getByLabelText(/Tipo de documento/i), { target: { value: 'cedula_uruguaya' } });
    fireEvent.change(screen.getByLabelText(/Cédula de identidad uruguaya/i), { target: { value: '34567894' } });
    fireEvent.change(screen.getByLabelText(/Identidad de género/i), { target: { value: 'Mujer' } });
    fireEvent.change(screen.getByLabelText(/Raza \/ etnia/i), { target: { value: 'Blanca' } });
    fireEvent.change(screen.getByLabelText(/País de nacimiento/i), { target: { value: 'Uruguay' } });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 2: Residencia y contacto — ingresar celular sin blur y presionar Enter + submit
    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: 'lucia@example.test' } });
    fireEvent.change(screen.getByLabelText(/Ocupación actual/i), { target: { value: 'Docente' } });
    const phoneInput = container.querySelector('#input-celular') as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: '099 123 456' } });
    fireEvent.keyDown(phoneInput, { key: 'Enter' });
    fireEvent.submit(container.querySelector('form')!);

    // Paso 3: Académico
    expect(screen.getByRole('heading', { name: 'Trayectoria académica' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Estudios cursados/i), { target: { value: 'Universitario' } });
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ninguna' }));
    fireEvent.click(screen.getByLabelText(/No poseo actualmente título/i));
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 4: Documentos
    const dummyPdf = new File(['pdf'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText(/Documento de identidad/i), { target: { files: [dummyPdf] } });
    fireEvent.change(screen.getByLabelText(/Curriculum Vitae/i), { target: { files: [dummyPdf] } });
    await waitFor(() => {
      expect(screen.getByText('identidad.pdf')).toBeInTheDocument();
      expect(screen.getByText('cv.pdf')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Siguiente/i }));

    // Paso 5: Declaración
    const noRadios = screen.getAllByRole('radio', { name: 'No' });
    fireEvent.click(noRadios[0]!);
    fireEvent.change(screen.getByLabelText(/¿Cuál fue el principal medio por el que conociste esta propuesta\?/i), {
      target: { value: 'Web' },
    });
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[1]!);
    fireEvent.click(yesRadios[2]!);

    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i }));

    await waitFor(() => {
      expect(handleSubmit).toHaveBeenCalledTimes(1);
    });
    const [submittedValues] = handleSubmit.mock.calls[0] as [Record<string, string>, unknown[]];
    expect(submittedValues.celular).toBe('+59899123456');
  });

  it('normaliza el celular al enviar el formulario directamente con fireEvent.submit sin keyDown ni blur', async () => {
    const handleSubmit = vi.fn().mockResolvedValue(undefined);
    const contactAndDeclForm: FormDefinition = {
      ...seminarForm,
      steps: [
        { id: 'contacto', title: 'Residencia y contacto', order: 1 },
        { id: 'declaracion', title: 'Convenios y declaraciones', order: 2 },
      ],
      inputs: [
        { key: 'paisResidencia', label: 'País de residencia', type: 'text', required: true, stepId: 'contacto' },
        { key: 'ciudadResidencia', label: 'Ciudad de residencia', type: 'text', required: true, stepId: 'contacto' },
        { key: 'celular', label: 'Celular', type: 'tel', required: true, stepId: 'contacto' },
        { key: 'tieneConvenio', label: '¿Te corresponde algún convenio?', type: 'select', required: true, stepId: 'declaracion' },
        { key: 'fuente', label: '¿Cómo conociste esta propuesta?', type: 'select', required: true, stepId: 'declaracion' },
        { key: 'aceptaDifusion', label: '¿Autorizás la difusión de imagen por parte de FLACSO Uruguay?', type: 'select', required: true, stepId: 'declaracion' },
      ],
      documents: [],
    };

    const { container } = render(
      <PreinscriptionWizard form={contactAndDeclForm} onSubmit={handleSubmit} />,
    );
    startWizard();

    fireEvent.change(screen.getByLabelText(/País de residencia/i), { target: { value: 'Uruguay' } });
    fireEvent.change(screen.getByLabelText(/Ciudad de residencia/i), { target: { value: 'Montevideo' } });
    const phoneInput = container.querySelector('#input-celular') as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: '099 123 456' } });

    // Envío directo del <form> sin blur ni keyDown
    fireEvent.submit(container.querySelector('form')!);

    expect(screen.getByRole('heading', { name: 'Convenios y declaraciones' })).toBeInTheDocument();
    const noRadios = screen.getAllByRole('radio', { name: 'No' });
    fireEvent.click(noRadios[0]!);
    fireEvent.change(screen.getByLabelText(/¿Cómo conociste esta propuesta\?/i), { target: { value: 'Web' } });
    const yesRadios = screen.getAllByRole('radio', { name: 'Sí' });
    fireEvent.click(yesRadios[1]!);

    fireEvent.click(screen.getByRole('button', { name: /Revisar datos/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirmar y enviar preinscripción/i }));

    await waitFor(() => {
      expect(handleSubmit).toHaveBeenCalledTimes(1);
    });
    const [submittedValues] = handleSubmit.mock.calls[0] as [Record<string, string>, unknown[]];
    expect(submittedValues.celular).toBe('+59899123456');
  });
});
