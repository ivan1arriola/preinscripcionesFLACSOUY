import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TitleDocumentFields } from './TitleDocumentFields.js';
import type { DocumentDefinition, SubmissionFileToken } from '@flacso/contracts';
import { apiClient } from '../api/client.js';

vi.mock('../api/client.js', () => ({
  apiClient: {
    removeUpload: vi.fn().mockResolvedValue(undefined),
  },
}));

describe('TitleDocumentFields Component', () => {
  const tituloDoc: DocumentDefinition = {
    key: 'titulo',
    label: 'Título de grado o terciario',
    required: true,
    canDefer: false,
    maxFiles: 1,
    maxBytes: 10 * 1024 * 1024,
    acceptedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    companionInputKey: 'tituloDenominacion',
    alternative: {
      kind: 'absence',
      valueKey: 'sinTituloActual',
      activeValue: 'Si',
      label: 'No poseo actualmente título',
    },
  };

  it('renders title denomination, file input, and absence checkbox together', () => {
    render(
      <TitleDocumentFields
        document={tituloDoc}
        values={{}}
        errors={{}}
        files={[]}
        disabled={false}
        onChange={vi.fn()}
        onUpload={vi.fn()}
        onFileToken={vi.fn()}
        onRemoveToken={vi.fn()}
      />
    );

    expect(screen.getByLabelText(/Denominación del título/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Archivo del título/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/No poseo actualmente título/i)).toBeInTheDocument();
  });

  it('rendersReversibleTitleAbsenceToggle: marking absence hides inputs, cleans values, and calls removeUpload', async () => {
    const onChange = vi.fn();
    const onRemoveToken = vi.fn();
    const uploadedFile: SubmissionFileToken = {
      token: 'tok-tit-123',
      fieldKey: 'titulo',
      originalName: 'titulo.pdf',
      size: 1024,
      mimeType: 'application/pdf',
    };

    const { rerender } = render(
      <TitleDocumentFields
        document={tituloDoc}
        values={{ sinTituloActual: 'No', tituloDenominacion: 'Licenciada' }}
        errors={{}}
        files={[uploadedFile]}
        disabled={false}
        onChange={onChange}
        onUpload={vi.fn()}
        onFileToken={vi.fn()}
        onRemoveToken={onRemoveToken}
      />
    );

    const checkbox = screen.getByLabelText(/No poseo actualmente título/i);
    expect(checkbox).not.toBeChecked();
    expect(screen.getByLabelText(/Denominación del título/i)).toBeInTheDocument();

    // Check "No poseo actualmente título"
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(apiClient.removeUpload).toHaveBeenCalledWith('tok-tit-123');
      expect(onRemoveToken).toHaveBeenCalledWith(uploadedFile);
      expect(onChange).toHaveBeenCalledWith('sinTituloActual', 'Si');
      expect(onChange).toHaveBeenCalledWith('tituloDenominacion', '');
    });

    // Rerender with sinTituloActual: 'Si' and no files
    rerender(
      <TitleDocumentFields
        document={tituloDoc}
        values={{ sinTituloActual: 'Si', tituloDenominacion: '' }}
        errors={{}}
        files={[]}
        disabled={false}
        onChange={onChange}
        onUpload={vi.fn()}
        onFileToken={vi.fn()}
        onRemoveToken={onRemoveToken}
      />
    );

    expect(screen.queryByLabelText(/Denominación del título/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Archivo del título/i)).not.toBeInTheDocument();

    // Uncheck absence: restores inputs
    const checkedBox = screen.getByLabelText(/No poseo actualmente título/i);
    fireEvent.click(checkedBox);

    expect(onChange).toHaveBeenCalledWith('sinTituloActual', 'No');
  });

  it('renders accessible decision card with descriptive guidance and clickable description', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TitleDocumentFields
        document={tituloDoc}
        values={{ sinTituloActual: 'No' }}
        errors={{}}
        files={[]}
        disabled={false}
        onChange={onChange}
        onUpload={vi.fn()}
        onFileToken={vi.fn()}
        onRemoveToken={vi.fn()}
      />
    );

    const checkbox = screen.getByRole('checkbox', { name: /No poseo actualmente título/i });
    expect(checkbox).not.toBeChecked();
    expect(
      screen.getByText(/Marque esta opción únicamente si no cuenta con un título de grado/i)
    ).toBeInTheDocument();

    // Clicking the description triggers toggle
    fireEvent.click(screen.getByText(/Marque esta opción únicamente si no cuenta con un título de grado/i));
    expect(onChange).toHaveBeenCalledWith('sinTituloActual', 'Si');

    // Rerender as checked/absent
    rerender(
      <TitleDocumentFields
        document={tituloDoc}
        values={{ sinTituloActual: 'Si' }}
        errors={{}}
        files={[]}
        disabled={false}
        onChange={onChange}
        onUpload={vi.fn()}
        onFileToken={vi.fn()}
        onRemoveToken={vi.fn()}
      />
    );

    expect(
      screen.getByText(/Ha declarado no poseer título. Se omitirá la denominación y la carga del comprobante./i)
    ).toBeInTheDocument();
  });
  it('keeps the title file and does not activate absence when server deletion fails', async () => {
    vi.mocked(apiClient.removeUpload).mockRejectedValueOnce(new Error('No se pudo quitar el archivo del servidor.'));
    const onChange = vi.fn();
    const onRemoveToken = vi.fn();
    const uploadedFile: SubmissionFileToken = {
      token: 'tok-tit-failed',
      fieldKey: 'titulo',
      originalName: 'titulo.pdf',
      size: 1024,
      mimeType: 'application/pdf',
    };

    render(
      <TitleDocumentFields
        document={tituloDoc}
        values={{ sinTituloActual: 'No', tituloDenominacion: 'Licenciada' }}
        errors={{}}
        files={[uploadedFile]}
        disabled={false}
        onChange={onChange}
        onUpload={vi.fn()}
        onFileToken={vi.fn()}
        onRemoveToken={onRemoveToken}
      />
    );

    const checkbox = screen.getByRole('checkbox', { name: /No poseo actualmente título/i });
    fireEvent.click(checkbox);

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron quitar todos los archivos');
    expect(checkbox).not.toBeChecked();
    expect(screen.getByText('titulo.pdf')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(onRemoveToken).not.toHaveBeenCalled();
  });

});

describe('TitleDocumentFields helpText (R1)', () => {
  const doc: DocumentDefinition = {
    key: 'titulo',
    label: 'Título de grado o terciario',
    required: true,
    maxFiles: 1,
    acceptedMimeTypes: ['application/pdf'],
    companionInputKey: 'tituloDenominacion',
    alternative: { kind: 'absence', valueKey: 'sinTituloActual', activeValue: 'Si', label: 'No poseo actualmente título' },
  };
  const renderIt = (document: DocumentDefinition) =>
    render(
      <TitleDocumentFields document={document} values={{}} errors={{}} files={[]} disabled={false}
        onChange={vi.fn()} onUpload={vi.fn()} onFileToken={vi.fn()} onRemoveToken={vi.fn()} />,
    );

  it('muestra la ayuda y la enlaza al campo de denominación y a la casilla', () => {
    renderIt({ ...doc, helpText: 'Subí la copia legalizada por la oficina competente.' });
    const hint = screen.getByText('Subí la copia legalizada por la oficina competente.');
    expect(hint).toHaveClass('field-hint');
    expect(screen.getByLabelText(/Denominación del título/i)).toHaveAttribute('aria-describedby', expect.stringContaining(hint.id));
    expect(screen.getByRole('checkbox')).toHaveAttribute('aria-describedby', expect.stringContaining(hint.id));
  });

  it('sin helpText no menciona legalización', () => {
    const { container } = renderIt(doc);
    expect(container.textContent).not.toMatch(/legaliz/i);
  });
});
