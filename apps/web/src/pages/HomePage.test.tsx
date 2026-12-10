import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { HomePage } from './HomePage.js';
import { apiClient } from '../api/client.js';
import type { DiagnosticTarget } from '@flacso/contracts';

vi.mock('../api/client.js', async () => {
  const actual = await vi.importActual<typeof import('../api/client.js')>('../api/client.js');
  return {
    ...actual,
    apiClient: {
      listTargets: vi.fn(),
      getTarget: vi.fn(),
      submit: vi.fn(),
    },
  };
});

describe('HomePage Component', () => {
  const mockTargets: DiagnosticTarget[] = [
    {
      id: 'davia-c11',
      kind: 'academic_offer',
      title: 'DAVIA Cohorte 11',
      registrationOpen: true,
      offerType: 'diploma',
      configRevision: 'rev-1',
      status: 'operational',
      issues: [],
    },
    {
      id: 'mg-c8',
      kind: 'academic_offer',
      title: 'Maestría en Género Cohorte 8',
      registrationOpen: false,
      offerType: 'maestria',
      configRevision: 'rev-2',
      status: 'closed',
      issues: [],
    },
    {
      id: 'inc-1',
      kind: 'academic_offer',
      title: 'Oferta Incompatible',
      registrationOpen: true,
      offerType: 'especializacion',
      configRevision: 'rev-3',
      status: 'incompatible',
      issues: ['Clave de input no soportada: campo_desconocido'],
    },
    {
      id: 'sem-1',
      kind: 'seminar',
      title: 'Seminario de Investigación Cualitativa',
      registrationOpen: true,
      configRevision: 'rev-4',
      status: 'operational',
      issues: [],
    },
  ];

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('renders target list with correct status badges and issues', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue(mockTargets);
    const onSelect = vi.fn();

    render(<HomePage onSelectTarget={onSelect} />);

    expect(screen.getByText('Estamos preparando la oferta')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('DAVIA Cohorte 11')).toBeInTheDocument();
      expect(screen.getByText('Maestría en Género Cohorte 8')).toBeInTheDocument();
      expect(screen.getByText('Oferta Incompatible')).toBeInTheDocument();
    });

    expect(screen.getByRole('tab', { name: /Oferta académica/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Seminarios/i })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('heading', { name: 'Oferta académica' })).toBeInTheDocument();
    expect(screen.getByText('3 propuestas')).toBeInTheDocument();

    expect(screen.getByText('Abierta')).toBeInTheDocument();
    expect(screen.getByText('Cerrada')).toBeInTheDocument();
    expect(screen.getByText('Incompatible')).toBeInTheDocument();
    expect(screen.getByText(/campo_desconocido/i)).toBeInTheDocument();

    const openBtn = screen.getAllByRole('button', { name: /Completar preinscripción/i })[0]!;
    fireEvent.click(openBtn);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'davia-c11' }));

    fireEvent.click(screen.getByRole('tab', { name: /Seminarios/i }));
    expect(screen.getByRole('heading', { name: 'Seminarios' })).toBeInTheDocument();
    expect(screen.getByText('Seminario de Investigación Cualitativa')).toBeInTheDocument();
  });

  it('presents a clear catalogue introduction and summary after loading', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue([mockTargets[0]!]);

    render(<HomePage onSelectTarget={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Elegí tu próxima propuesta de formación' })).toBeInTheDocument();
    expect(screen.getByLabelText('1 propuesta disponible')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Catálogo de propuestas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completar preinscripción' })).toBeInTheDocument();
  });

  it('keeps one academic category open at a time', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue(mockTargets);

    render(<HomePage onSelectTarget={vi.fn()} />);

    await waitFor(() => expect(screen.getByTestId('offer-group-diploma')).toBeInTheDocument());

    expect(screen.getByTestId('offer-group-maestria')).not.toHaveAttribute('open');
    expect(screen.getByTestId('offer-group-especializacion')).not.toHaveAttribute('open');
    expect(screen.getByTestId('offer-group-diploma')).not.toHaveAttribute('open');

    fireEvent.click(screen.getByText('Diplomas'));
    expect(screen.getByTestId('offer-group-diploma')).toHaveAttribute('open');

    fireEvent.click(screen.getByText('Maestrías'));
    expect(screen.getByTestId('offer-group-maestria')).toHaveAttribute('open');
    expect(screen.getByTestId('offer-group-diploma')).not.toHaveAttribute('open');
  });

  it('filters the active catalogue tab by proposal title', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue(mockTargets);

    render(<HomePage onSelectTarget={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole('searchbox', { name: /Buscar propuesta/i })).toBeInTheDocument());

    fireEvent.change(screen.getByRole('searchbox', { name: /Buscar propuesta/i }), { target: { value: 'DAVIA' } });

    expect(screen.getByTestId('offer-group-diploma')).toBeInTheDocument();
    expect(screen.queryByTestId('offer-group-maestria')).not.toBeInTheDocument();
    expect(screen.queryByTestId('offer-group-especializacion')).not.toBeInTheDocument();
  });

  it('does not duplicate seminar cards for historical editions under the same permalink', async () => {
    const targetsWithEditions: DiagnosticTarget[] = [
      {
        id: 'sem-ed1',
        kind: 'seminar',
        title: 'Seminario Cualitativo Edición 1',
        registrationOpen: false,
        registrationAvailability: 'closed',
        configRevision: 'rev-1',
        status: 'closed',
        issues: [],
        urls: {
          legacyRegistration: 'https://flacso.edu.uy/seminario/investigacion-cualitativa/',
        },
      },
      {
        id: 'sem-ed2',
        kind: 'seminar',
        title: 'Seminario Cualitativo Edición 2',
        registrationOpen: true,
        registrationAvailability: 'open',
        configRevision: 'rev-2',
        status: 'operational',
        issues: [],
        urls: {
          legacyRegistration: 'https://flacso.edu.uy/seminario/investigacion-cualitativa/',
        },
      },
    ];

    vi.mocked(apiClient.listTargets).mockResolvedValue(targetsWithEditions);

    render(<HomePage onSelectTarget={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole('tab', { name: /Seminarios/i })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('tab', { name: /Seminarios/i }));
    expect(screen.getByRole('heading', { name: 'Seminarios' })).toBeInTheDocument();

    expect(screen.getByText('Seminario Cualitativo Edición 2')).toBeInTheDocument();
    expect(screen.queryByText('Seminario Cualitativo Edición 1')).not.toBeInTheDocument();
  });

  it('does not duplicate academic offer cards for historical cohorts under the same permalink', async () => {
    const targetsWithCohorts: DiagnosticTarget[] = [
      {
        id: 'mg-c10',
        kind: 'academic_offer',
        title: 'Maestría en Género Cohorte 10',
        offerType: 'maestria',
        registrationOpen: false,
        registrationAvailability: 'closed',
        configRevision: 'rev-1',
        status: 'closed',
        issues: [],
        urls: {
          legacyRegistration: 'https://preinscripciones.flacso.edu.uy/oferta/maestria-genero/',
        },
      },
      {
        id: 'mg-c11',
        kind: 'academic_offer',
        title: 'Maestría en Género Cohorte 11',
        offerType: 'maestria',
        registrationOpen: true,
        registrationAvailability: 'open',
        configRevision: 'rev-2',
        status: 'operational',
        issues: [],
        urls: {
          legacyRegistration: 'https://preinscripciones.flacso.edu.uy/oferta/maestria-genero/',
        },
      },
    ];

    vi.mocked(apiClient.listTargets).mockResolvedValue(targetsWithCohorts);

    render(<HomePage onSelectTarget={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Maestría en Género Cohorte 11')).toBeInTheDocument());
    expect(screen.queryByText('Maestría en Género Cohorte 10')).not.toBeInTheDocument();
    expect(screen.getByLabelText('1 propuesta disponible')).toBeInTheDocument();
  });

  it('filters academic offers ignoring accents when searching without tildes', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue(mockTargets);

    render(<HomePage onSelectTarget={vi.fn()} />);

    const searchbox = await screen.findByRole('searchbox', { name: /Buscar propuesta/i });

    fireEvent.change(searchbox, { target: { value: 'genero' } });
    expect(screen.getByText('Maestría en Género Cohorte 8')).toBeInTheDocument();
    expect(screen.getByTestId('offer-group-maestria')).toBeInTheDocument();
    expect(screen.queryByTestId('offer-group-diploma')).not.toBeInTheDocument();

    fireEvent.change(searchbox, { target: { value: 'maestria' } });
    expect(screen.getByText('Maestría en Género Cohorte 8')).toBeInTheDocument();
    expect(screen.getByTestId('offer-group-maestria')).toBeInTheDocument();
    expect(screen.queryByTestId('offer-group-diploma')).not.toBeInTheDocument();
  });

  it('matches bidirectionally across uppercase, dieresis and enye', async () => {
    const accentFixtures: DiagnosticTarget[] = [
      {
        id: 'mg-c8',
        kind: 'academic_offer',
        title: 'Maestría en Género Cohorte 8',
        registrationOpen: false,
        offerType: 'maestria',
        configRevision: 'rev-1',
        status: 'closed',
        issues: [],
      },
      {
        id: 'dip-bilingue',
        kind: 'academic_offer',
        title: 'Diploma en Educación Bilingüe',
        registrationOpen: true,
        offerType: 'diploma',
        configRevision: 'rev-2',
        status: 'operational',
        issues: [],
      },
      {
        id: 'esp-ninez',
        kind: 'academic_offer',
        title: 'Especialización en Niñez y Adolescencia',
        registrationOpen: true,
        offerType: 'especializacion',
        configRevision: 'rev-3',
        status: 'operational',
        issues: [],
      },
      {
        id: 'dipl-gp',
        kind: 'academic_offer',
        title: 'Diplomado en Gestion Publica',
        registrationOpen: true,
        offerType: 'diplomado',
        configRevision: 'rev-4',
        status: 'operational',
        issues: [],
      },
    ];

    vi.mocked(apiClient.listTargets).mockResolvedValue(accentFixtures);

    render(<HomePage onSelectTarget={vi.fn()} />);

    const searchbox = await screen.findByRole('searchbox', { name: /Buscar propuesta/i });

    const cases: Array<{ query: string; expected: string }> = [
      { query: 'GÉNERO', expected: 'Maestría en Género Cohorte 8' },
      { query: 'bilingue', expected: 'Diploma en Educación Bilingüe' },
      { query: 'ninez', expected: 'Especialización en Niñez y Adolescencia' },
      { query: 'gestión pública', expected: 'Diplomado en Gestion Publica' },
    ];

    for (const { query, expected } of cases) {
      fireEvent.change(searchbox, { target: { value: query } });
      await waitFor(() => {
        expect(screen.getByText(expected)).toBeInTheDocument();
        for (const other of accentFixtures) {
          if (other.title !== expected) {
            expect(screen.queryByText(other.title)).not.toBeInTheDocument();
          }
        }
      });
    }
  });

  it('filters seminars without accents and shows empty state when no results match', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue(mockTargets);

    render(<HomePage onSelectTarget={vi.fn()} />);

    const seminarsTab = await screen.findByRole('tab', { name: /Seminarios/i });
    fireEvent.click(seminarsTab);

    const searchbox = screen.getByRole('searchbox', { name: /Buscar propuesta/i });

    fireEvent.change(searchbox, { target: { value: 'investigacion' } });
    expect(screen.getByText('Seminario de Investigación Cualitativa')).toBeInTheDocument();
    expect(screen.queryByText('No encontramos propuestas para esa búsqueda.')).not.toBeInTheDocument();

    fireEvent.change(searchbox, { target: { value: 'inexistente' } });
    expect(screen.queryByText('Seminario de Investigación Cualitativa')).not.toBeInTheDocument();
    expect(screen.getByText('No encontramos propuestas para esa búsqueda.')).toBeInTheDocument();
  });

  it('trims surrounding whitespace and shows all academic offers on whitespace-only query', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue(mockTargets);

    render(<HomePage onSelectTarget={vi.fn()} />);

    const searchbox = await screen.findByRole('searchbox', { name: /Buscar propuesta/i });

    fireEvent.change(searchbox, { target: { value: '  genero  ' } });
    expect(screen.getByText('Maestría en Género Cohorte 8')).toBeInTheDocument();
    expect(screen.getByTestId('offer-group-maestria')).toBeInTheDocument();
    expect(screen.queryByTestId('offer-group-diploma')).not.toBeInTheDocument();

    fireEvent.change(searchbox, { target: { value: '   ' } });
    expect(screen.getByText('DAVIA Cohorte 11')).toBeInTheDocument();
    expect(screen.getByText('Maestría en Género Cohorte 8')).toBeInTheDocument();
    expect(screen.getByText('Oferta Incompatible')).toBeInTheDocument();
    expect(screen.getByText('3 propuestas')).toBeInTheDocument();
  });

  it('keeps an open academic group open while searching and resets open groups on tab switch', async () => {
    vi.mocked(apiClient.listTargets).mockResolvedValue(mockTargets);

    render(<HomePage onSelectTarget={vi.fn()} />);

    await waitFor(() => expect(screen.getByTestId('offer-group-diploma')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Diplomas'));
    expect(screen.getByTestId('offer-group-diploma')).toHaveAttribute('open');

    fireEvent.change(screen.getByRole('searchbox', { name: /Buscar propuesta/i }), { target: { value: 'DAVIA' } });
    expect(screen.getByTestId('offer-group-diploma')).toHaveAttribute('open');

    fireEvent.click(screen.getByRole('tab', { name: /Seminarios/i }));
    expect(screen.getByTestId('offer-group-seminarios')).not.toHaveAttribute('open');

    fireEvent.click(screen.getByRole('tab', { name: /Oferta académica/i }));
    expect(screen.getByTestId('offer-group-maestria')).not.toHaveAttribute('open');
    expect(screen.getByTestId('offer-group-especializacion')).not.toHaveAttribute('open');
    expect(screen.getByTestId('offer-group-diploma')).not.toHaveAttribute('open');
  });
});
