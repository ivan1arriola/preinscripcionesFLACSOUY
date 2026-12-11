import React, { useState } from 'react';
import type { FormDefinition, SubmissionFileToken } from '@flacso/contracts';
import {
  LANGUAGE_NONE_OPTION,
  RECOMMENDATION_DETAIL_OPTIONS,
  getChannelDetailConfig,
  parseLenguasValue,
} from '@flacso/contracts';
import { apiClient } from '../api/client.js';
import { trackDocumentUpload, trackFormError, trackUploadError } from '../api/meta-pixel.js';
import { OrientationMentionFields } from './OrientationMentionFields.js';
import { UniversalFields } from './UniversalFields.js';
import { DocumentUploadFields } from './DocumentUploadFields.js';
import { PreinscriptionWizard } from './PreinscriptionWizard.js';
import { useUploadKeepAlive } from './useUploadKeepAlive.js';
import { withoutExpiredFiles } from '../api/file-errors.js';

const NO_EXPIRED_FIELDS: string[] = [];

interface DynamicFormProps {
  form: FormDefinition;
  onSubmit: (values: Record<string, string>, files?: SubmissionFileToken[]) => Promise<void>;
  isSubmitting?: boolean;
  serverErrors?: Record<string, string[]>;
  /** Campos de documentos cuyos archivos ya no están en el servidor. */
  expiredFields?: string[];
}

export const DynamicForm: React.FC<DynamicFormProps> = ({
  form,
  onSubmit,
  isSubmitting = false,
  serverErrors = {},
  expiredFields = NO_EXPIRED_FIELDS,
}) => {
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<SubmissionFileToken[]>([]);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  const usesWizard = !!form.steps && form.steps.length > 0;
  // El asistente por pasos guarda y renueva sus propios archivos; este camino es el formulario de una sola página.
  useUploadKeepAlive(!usesWizard && files.length > 0, apiClient.keepAlive);
  React.useEffect(() => {
    if (!usesWizard && expiredFields.length > 0) setFiles((current) => withoutExpiredFiles(current, expiredFields));
  }, [usesWizard, expiredFields]);
  const hasOrientationInput = form.inputs.some((input) => input.key === 'orientacion');
  const hasMentionInput = form.inputs.some((input) => input.key === 'mencion');
  const orientacionInput = form.inputs.find((input) => input.key === 'orientacion');
  const mencionInput = form.inputs.find((input) => input.key === 'mencion');

  const handleInputChange = (key: string, value: string) => {
    const channelChanged = key === 'fuente' && value !== (values.fuente ?? '');
    setValues((current) => ({
      ...current,
      [key]: value,
      ...(key === 'fuente' && value !== (current.fuente ?? '') ? { fuenteDetalle: '' } : {}),
    }));
    setClientErrors((current) => {
      const next = { ...current };
      delete next[key];
      if (channelChanged) delete next.fuenteDetalle;
      return next;
    });
  };

  const visibleInput = (key: string) => {
    if (key === 'generoOtra') return values.genero === 'Otra';
    if (key === 'convenioWordpressId') return values.tieneConvenio === 'Si';
    if (key === 'posgradoCual') return values.posgradoFlacso === 'Si';
    if (key === 'fuenteDetalle') return Boolean(getChannelDetailConfig(values.fuente));
    return true;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.registrationOpen) return;
    const errors: Record<string, string> = {};
    for (const input of form.inputs) {
      if (!visibleInput(input.key)) continue;
      if (input.required && !(values[input.key] || '').trim()) errors[input.key] = `El campo ${input.label} es obligatorio.`;
    }
    const lenguasRaw = (values.lenguas || '').trim();
    if (lenguasRaw) {
      const parsedLenguas = parseLenguasValue(lenguasRaw);
      if (parsedLenguas.invalidTokens.length > 0) {
        errors.lenguas = 'Seleccioná opciones válidas de lengua.';
      } else if (parsedLenguas.selected.includes(LANGUAGE_NONE_OPTION) && (parsedLenguas.selected.length > 1 || parsedLenguas.hasOther)) {
        errors.lenguas = 'No podés combinar «Ninguna» con otras lenguas.';
      } else if (parsedLenguas.hasOther && !parsedLenguas.otherText) {
        errors.lenguas = 'Indicá cuál otra lengua podés leer.';
      }
    }
    const detailConfig = getChannelDetailConfig(values.fuente);
    const fuenteDetalle = (values.fuenteDetalle || '').trim();
    if (detailConfig?.required && !fuenteDetalle) {
      errors.fuenteDetalle = 'Indicá cuál fue el medio por el que conociste esta propuesta.';
    } else if (
      values.fuente === 'Recomendacion' &&
      fuenteDetalle &&
      !(RECOMMENDATION_DETAIL_OPTIONS as readonly string[]).includes(fuenteDetalle)
    ) {
      errors.fuenteDetalle = 'La opción de recomendación seleccionada no es válida.';
    }
    for (const document of form.documents ?? []) {
      if (document.required && !document.canDefer && !files.some((file) => file.fieldKey === document.key)) {
        errors[document.key] = `El documento ${document.label} es obligatorio.`;
      }
    }
    if (Object.keys(errors).length > 0) {
      trackFormError('VALIDATION_ERROR', Object.keys(errors)[0]);
      setClientErrors(errors);
      return;
    }
    setClientErrors({});
    await onSubmit(values, files);
  };

  if (form.steps && form.steps.length > 0) {
    return (
      <PreinscriptionWizard
        form={form}
        onSubmit={(vals, fls) => onSubmit(vals, fls)}
        isSubmitting={isSubmitting}
        serverErrors={serverErrors}
        expiredFields={expiredFields}
      />
    );
  }

  const errors: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(clientErrors)) errors[key] = value;
  for (const [key, messages] of Object.entries(serverErrors)) errors[key] = messages.join(', ');
  const regularInputs = form.inputs.filter(
    (input) =>
      input.key !== 'orientacion' &&
      input.key !== 'mencion' &&
      input.key !== 'tituloDenominacion' &&
      input.key !== 'sinTituloActual'
  );

  return <form onSubmit={handleSubmit} className="space-y-6 bg-white p-6 rounded-lg shadow">
    {!form.registrationOpen && <div className="p-4 mb-4 text-sm text-amber-800 rounded-lg bg-amber-50 border border-amber-200" role="alert"><strong>Preinscripción cerrada:</strong> Este destino académico no se encuentra aceptando preinscripciones actualmente.</div>}
    {serverErrors._form && <div className="p-4 mb-4 text-sm text-red-800 rounded-lg bg-red-50 border border-red-200" role="alert">{serverErrors._form.join(', ')}</div>}
    <UniversalFields inputs={regularInputs} values={values} errors={errors} disabled={!form.registrationOpen || isSubmitting} onChange={handleInputChange} agreements={form.agreements ?? []} />
    {(hasOrientationInput || hasMentionInput) && (form.orientations.length > 0 || (form.mentions?.length ?? 0) > 0) && <OrientationMentionFields
      orientations={hasOrientationInput ? form.orientations : []}
      mentions={form.mentions ?? []}
      selectedOrientation={values.orientacion || ''}
      selectedMention={values.mencion || ''}
      onOrientationChange={(value) => handleInputChange('orientacion', value)}
      onMentionChange={(value) => handleInputChange('mencion', value)}
      orientationRequired={orientacionInput?.required ?? true}
      mentionRequired={mencionInput?.required ?? false}
      orientationError={errors.orientacion}
      mentionError={errors.mencion}
      disabled={!form.registrationOpen || isSubmitting}
    />}
    <DocumentUploadFields
      documents={form.documents ?? []}
      files={files}
      values={values}
      disabled={!form.registrationOpen || isSubmitting}
      errors={errors}
      onChange={handleInputChange}
      onUpload={(fieldKey, file, onProgress) => apiClient.upload(form.targetId, fieldKey, file, onProgress).then((token) => { trackDocumentUpload(fieldKey, file); return token; }).catch((error) => { trackUploadError(error, fieldKey); throw error; })}
      onFileToken={(file) => setFiles((current) => {
        const definition = (form.documents ?? []).find((document) => document.key === file.fieldKey);
        if (definition?.maxFiles === 1) return [...current.filter((item) => item.fieldKey !== file.fieldKey), file];
        return [...current, file];
      })}
      onRemoveToken={(file) => setFiles((current) => current.filter((item) => item.token !== file.token))}
    />
    <div className="pt-4"><button type="submit" disabled={!form.registrationOpen || isSubmitting} className="w-full inline-flex justify-center py-2 px-4 border border-transparent shadow-sm text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed">{isSubmitting ? 'Enviando preinscripción...' : form.registrationOpen ? 'Enviar preinscripción' : 'Inscripción cerrada'}</button></div>
  </form>;
};
