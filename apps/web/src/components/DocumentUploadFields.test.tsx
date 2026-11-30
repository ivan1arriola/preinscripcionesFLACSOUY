import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { DocumentDefinition, SubmissionFileToken } from '@flacso/contracts';
import { apiClient } from '../api/client.js';
import { DocumentUploadFields } from './DocumentUploadFields.js';

const recommendation: DocumentDefinition = {
  key: 'cartaRecomendacion1',
  label: 'Primera carta de recomendación',
  required: true,
  maxFiles: 1,
  maxBytes: 10 * 1024 * 1024,
  acceptedMimeTypes: ['application/pdf'],
  alternative: {
    kind: 'defer',
    valueKey: 'cartaRecomendacion1Pendiente',
    activeValue: 'Si',
    label: 'Adjuntar posteriormente',
  },
};

const uploadedFile: SubmissionFileToken = {
  token: 'token-recommendation',
  fieldKey: recommendation.key,
  originalName: 'recomendacion.pdf',
  size: 2048,
  mimeType: 'application/pdf',
};

describe('DocumentUploadFields deferred documents', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the file and does not defer delivery when server deletion fails', async () => {
    vi.spyOn(apiClient, 'removeUpload').mockRejectedValueOnce(new Error('No se pudo quitar el archivo del servidor.'));
    const onChange = vi.fn();
    const onRemoveToken = vi.fn();

    render(
      <DocumentUploadFields
        documents={[recommendation]}
        files={[uploadedFile]}
        values={{ cartaRecomendacion1Pendiente: 'No' }}
        disabled={false}
        errors={{}}
        onChange={onChange}
        onUpload={vi.fn()}
        onFileToken={vi.fn()}
        onRemoveToken={onRemoveToken}
      />
    );

    fireEvent.click(screen.getByRole('radio', { name: /Adjuntar posteriormente/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron quitar todos los archivos');
    expect(screen.getByRole('radio', { name: /Adjuntar ahora/i })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Adjuntar posteriormente/i })).not.toBeChecked();
    expect(screen.getByText('recomendacion.pdf')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    expect(onRemoveToken).not.toHaveBeenCalled();
  });
});
