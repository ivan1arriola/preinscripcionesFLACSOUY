import React from 'react';
import type { DocumentDefinition, SubmissionFileToken } from '@flacso/contracts';
import { apiClient } from '../api/client.js';
import { UploadedFileChip } from './UploadedFileChip.js';
import { fileLimitInfo } from './file-limits.js';
import { ResumableFileUploader } from './ResumableFileUploader.js';

export interface TitleDocumentFieldsProps {
  document: DocumentDefinition;
  values: Record<string, string>;
  errors: Record<string, string | undefined>;
  files: SubmissionFileToken[];
  disabled: boolean;
  onChange: (key: string, value: string) => void;
  onUpload: (fieldKey: string, file: File, onProgress?: (percent: number, remainingSeconds?: number) => void) => Promise<SubmissionFileToken>;
  onFileToken: (file: SubmissionFileToken) => void;
  onRemoveToken: (file: SubmissionFileToken) => void;
}

export const TitleDocumentFields: React.FC<TitleDocumentFieldsProps> = ({
  document,
  values,
  errors,
  files,
  disabled,
  onChange,
  onUpload,
  onFileToken,
  onRemoveToken,
}) => {
  const helpId = React.useId();
  const describedBy = document.helpText ? helpId : undefined;
  const isAbsent = values.sinTituloActual === 'Si';
  const denomination = values.tituloDenominacion ?? '';
  const uploadedFiles = files.filter((f) => f.fieldKey === document.key);
  const { max, multi, full } = fileLimitInfo(document, uploadedFiles.length);
  const denominationError = errors.tituloDenominacion;
  const fileError = errors[document.key];
  const [removalError, setRemovalError] = React.useState<string | null>(null);
  const [removingFiles, setRemovingFiles] = React.useState(false);

  const handleToggleAbsence = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const checked = e.target.checked;
    setRemovalError(null);
    if (!checked) {
      onChange('sinTituloActual', 'No');
      return;
    }

    setRemovingFiles(true);
    const failedFiles: string[] = [];
    try {
      for (const file of uploadedFiles) {
        try {
          await apiClient.removeUpload(file.token);
          onRemoveToken(file);
        } catch {
          failedFiles.push(file.originalName);
        }
      }
      if (failedFiles.length > 0) {
        setRemovalError('No se pudieron quitar todos los archivos del servidor. La declaración no cambió; reintentá quitar los archivos pendientes.');
        return;
      }
      onChange('sinTituloActual', 'Si');
      onChange('tituloDenominacion', '');
    } finally {
      setRemovingFiles(false);
    }
  };

  const handleRemoveFile = async (file: SubmissionFileToken) => {
    await apiClient.removeUpload(file.token);
    onRemoveToken(file);
  };

  return (
    <div className="document-upload-card">
      <div>
        <h4 className="document-upload-card__title">
          {document.label} <span className="field-required">*</span>
        </h4>
        <p className="document-upload-card__formats">
          Ingrese la denominación de su título y adjunte el archivo correspondiente, o declare no poseer título actualmente.
        </p>
        {document.helpText && <p id={helpId} className="field-hint">{document.helpText}</p>}
      </div>

      {/* Decision card for title possession */}
      <div className={`panel-soft${isAbsent ? ' is-active' : ''}`} style={{ marginTop: '1rem' }}>
        <label
          htmlFor="toggle-sin-titulo"
          className="checkbox-row"
        >
          <input
            id="toggle-sin-titulo"
            type="checkbox"
            checked={isAbsent}
            aria-describedby={describedBy}
            disabled={disabled || removingFiles}
            onChange={handleToggleAbsence}
          />
          <div>
            <strong>
              No poseo actualmente título
            </strong>
            <span>
              {isAbsent
                ? 'Ha declarado no poseer título. Se omitirá la denominación y la carga del comprobante.'
                : 'Marque esta opción únicamente si no cuenta con un título de grado o terciario finalizado.'}
            </span>
          </div>
        </label>
      </div>
      {removalError && <p className="field-error" role="alert">{removalError}</p>}

      {!isAbsent && (
        <div className="fields-grid" style={{ marginTop: '1rem' }}>
          <div className={`field-group field-group--wide${denominationError ? ' has-error' : ''}`}>
            <label htmlFor="titulo-denominacion" className="field-label">
              Denominación del título <span className="field-required">*</span>
            </label>
            <input
              id="titulo-denominacion"
              type="text"
              value={denomination}
              disabled={disabled}
              placeholder="Ej. Licenciatura en Sociología"
              onChange={(e) => onChange('tituloDenominacion', e.target.value)}
              aria-invalid={denominationError ? true : undefined}
              aria-describedby={describedBy}
            />
            {denominationError && (
              <p className="field-error">{denominationError}</p>
            )}
          </div>

          <div className={`field-group field-group--wide${fileError ? ' has-error' : ''}`}>
            <label htmlFor={`file-${document.key}`} className="field-label">
              Archivo del título <span className="field-required">*</span>
            </label>
            <ResumableFileUploader document={document} disabled={disabled || full} availableSlots={max - uploadedFiles.length}
              onUpload={onUpload} onUploaded={onFileToken} className="dropzone" />
            <p className="field-hint">
              {multi
                ? `Formatos admitidos: PDF, JPG, PNG o WebP (máx. 10 MiB cada uno). Hasta ${max} archivos: podés combinar PDF e imágenes.`
                : 'Formatos admitidos: PDF, JPG, PNG o WebP (máx. 10 MiB)'}
            </p>
            {uploadedFiles.length > 0 && (
              <p className="field-hint">
                {multi ? `${uploadedFiles.length} de ${max} archivos cargados` : `${uploadedFiles.length} archivo cargado`}
              </p>
            )}
            {uploadedFiles.length > 0 && (
              <ul className="file-list">
                {uploadedFiles.map((file) => (
                  <UploadedFileChip key={file.token} file={file} disabled={disabled} onRemove={handleRemoveFile} />
                ))}
              </ul>
            )}
            {fileError && <p className="field-error">{fileError}</p>}
          </div>
        </div>
      )}
    </div>
  );
};
