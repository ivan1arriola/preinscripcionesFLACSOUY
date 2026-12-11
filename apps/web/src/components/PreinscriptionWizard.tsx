import React, { useState } from 'react';
import type { CountryCode } from 'libphonenumber-js';
import type { FormDefinition, FormStepDefinition, SubmissionFileToken } from '@flacso/contracts';
import {
  LANGUAGE_NONE_OPTION,
  RECOMMENDATION_DETAIL_OPTIONS,
  getChannelDetailConfig,
  parseLenguasValue,
} from '@flacso/contracts';
import { WizardProgress } from './WizardProgress.js';
import { FormStep } from './FormStep.js';
import { PreinscriptionSummary } from './PreinscriptionSummary.js';
import { PreinscriptionLoadingOverlay } from './PreinscriptionLoadingOverlay.js';
import { PreinscriptionStartCard } from './PreinscriptionStartCard.js';
import { MobileWizardNavigation } from './MobileWizardNavigation.js';
import { FormErrorSummary } from './FormErrorSummary.js';
import { FormHelp } from './FormHelp.js';
import { normalizePhoneInput } from './UniversalFields.js';
import { LANGUAGE_NOTICE, MAESTRIA_NEXT_STEPS } from '../content/form-copy.js';
import { apiClient } from '../api/client.js';
import { setCurrentFormStep, trackDocumentUpload, trackFormBegin, trackFormError, trackFormStepComplete, trackUploadError } from '../api/meta-pixel.js';
import { withoutExpiredFiles } from '../api/file-errors.js';
import { useUploadKeepAlive } from './useUploadKeepAlive.js';

const NO_EXPIRED_FIELDS: string[] = [];
const NO_SERVER_ERRORS: Record<string, string[]> = {};

interface PreinscriptionWizardProps {
  form: FormDefinition;
  onSubmit: (values: Record<string, string>, files: SubmissionFileToken[]) => Promise<void>;
  isSubmitting?: boolean;
  serverErrors?: Record<string, string[]>;
  /** Campos de documentos cuyos archivos venció el servidor: se quitan de pantalla para volver a cargarlos. */
  expiredFields?: string[];
  /** Renueva el vencimiento de los archivos subidos mientras el formulario está abierto. */
  onKeepAlive?: () => Promise<unknown>;
  onUpload?: (fieldKey: string, file: File, onProgress?: (percent: number, remainingSeconds?: number) => void) => Promise<SubmissionFileToken>;
}

export const PreinscriptionWizard: React.FC<PreinscriptionWizardProps> = ({
  form,
  onSubmit,
  isSubmitting = false,
  serverErrors = NO_SERVER_ERRORS,
  expiredFields = NO_EXPIRED_FIELDS,
  onKeepAlive = () => apiClient.keepAlive(),
  onUpload = (fieldKey, file, onProgress) => apiClient.upload(form.targetId, fieldKey, file, onProgress).then((token) => { trackDocumentUpload(fieldKey, file); return token; }).catch((error) => { trackUploadError(error, fieldKey); throw error; }),
}) => {
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [highestStepReached, setHighestStepReached] = useState(0);
  const [hasStarted, setHasStarted] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const valuesRef = React.useRef<Record<string, string>>(values);
  valuesRef.current = values;
  const [files, setFiles] = useState<SubmissionFileToken[]>([]);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  // El recuadro con la lista de errores aparece solo al intentar avanzar; al salir de un campo
  // se avisa junto al campo, sin mover el resto del formulario.
  const [summaryVisible, setSummaryVisible] = useState(false);
  const [dismissedServerErrors, setDismissedServerErrors] = useState<Set<string>>(() => new Set());
  const [activeUploads, setActiveUploads] = useState(0);
  const activeUploadsRef = React.useRef(0);

  const trackedUpload = async (
    fieldKey: string,
    file: File,
    onProgress?: (percent: number, remainingSeconds?: number) => void,
  ): Promise<SubmissionFileToken> => {
    activeUploadsRef.current += 1;
    setActiveUploads((count) => count + 1);
    try {
      return await onUpload(fieldKey, file, onProgress);
    } finally {
      activeUploadsRef.current = Math.max(0, activeUploadsRef.current - 1);
      setActiveUploads((count) => Math.max(0, count - 1));
    }
  };

  const hasActiveUploads = activeUploads > 0;

  // Los archivos subidos vencen a los 30 minutos sin actividad: mientras el formulario siga abierto se renuevan.
  useUploadKeepAlive(files.length > 0, onKeepAlive);
  // Si el servidor avisa que algunos ya no existen, se quitan de la pantalla en vez de mostrarlos como cargados.
  React.useEffect(() => {
    if (expiredFields.length > 0) setFiles((current) => withoutExpiredFiles(current, expiredFields));
  }, [expiredFields]);

  const steps: FormStepDefinition[] = form.steps && form.steps.length > 0
    ? [...form.steps].sort((a, b) => a.order - b.order)
    : [
        { id: 'personal', title: 'Datos personales y demográficos', order: 1 },
        { id: 'contacto', title: 'Residencia y contacto', order: 2 },
        { id: 'academico', title: 'Trayectoria académica', order: 3 },
        { id: 'documentos', title: 'Documentación requerida', order: 4 },
        { id: 'declaracion', title: 'Convenios y declaraciones', order: 5 },
      ];

  const currentStep = steps[currentStepIndex] || steps[0]!;
  React.useEffect(() => { if (hasStarted) setCurrentFormStep(currentStepIndex + 1, currentStep.title); }, [hasStarted, currentStepIndex, currentStep.title]);

  // Si el servidor rechaza campos al confirmar desde la pantalla de resumen, esa pantalla no los muestra:
  // se vuelve al primer paso con error para que la persona vea qué corregir.
  React.useEffect(() => {
    setDismissedServerErrors((prev) => (prev.size === 0 ? prev : new Set()));
    const fieldKeys = Object.keys(serverErrors).filter((key) => key !== '_form' && (serverErrors[key]?.length ?? 0) > 0);
    if (fieldKeys.length === 0) return;

    setSummaryVisible(true);
    if (isReviewing) {
      const stepIdOf = (key: string) =>
        form.inputs.find((input) => input.key === key)?.stepId
        ?? (form.documents ?? []).find((document) => document.key === key)?.stepId;
      const stepIndexes = fieldKeys
        .map((key) => steps.findIndex((step) => step.id === stepIdOf(key)))
        .filter((index) => index >= 0);

      setIsReviewing(false);
      setCurrentStepIndex(stepIndexes.length > 0 ? Math.min(...stepIndexes) : 0);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [serverErrors]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearServerError = (...keys: string[]) => {
    const relevant = keys.filter((key) => Boolean(serverErrors[key]?.length));
    if (relevant.length === 0) return;
    setDismissedServerErrors((prev) => {
      if (relevant.every((key) => prev.has(key))) return prev;
      const next = new Set(prev);
      for (const key of relevant) next.add(key);
      return next;
    });
  };

  const handleInputChange = (key: string, value: string) => {
    const prevValues = valuesRef.current;
    const channelChanged = key === 'fuente' && value !== (prevValues.fuente ?? '');
    const nextValues: Record<string, string> = {
      ...prevValues,
      [key]: value,
      ...(channelChanged ? { fuenteDetalle: '' } : {}),
    };
    valuesRef.current = nextValues;
    setValues(nextValues);
    setClientErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      if (channelChanged) delete next.fuenteDetalle;
      return next;
    });
    clearServerError(key);
    if (channelChanged) clearServerError('fuenteDetalle');
    if (key === 'sinTituloActual' && (value === 'Si' || value === 'true')) {
      clearServerError('titulo', 'tituloDenominacion');
    }
    for (const doc of form.documents ?? []) {
      if (doc.alternative?.kind === 'defer' && doc.alternative.valueKey === key && value === 'Si') {
        clearServerError(doc.key);
      }
    }
  };

  const handleFileToken = (token: SubmissionFileToken) => {
    setFiles((prev) => [...prev.filter((f) => f.token !== token.token), token]);
    setClientErrors((prev) => {
      const next = { ...prev };
      delete next[token.fieldKey];
      return next;
    });
    clearServerError(token.fieldKey);
  };

  const handleRemoveToken = (token: SubmissionFileToken) => {
    setFiles((prev) => prev.filter((f) => f.token !== token.token));
  };

  const normalizePendingPhoneBeforeSubmit = (): Record<string, string> => {
    const currentValues = valuesRef.current;
    const rawPhone = (currentValues.celular ?? '').trim();
    if (!rawPhone || rawPhone.startsWith('+')) return currentValues;
    const countrySelect = document.getElementById('phone-country') as HTMLSelectElement | null;
    const country = (countrySelect?.value || 'UY') as CountryCode;
    const normalized = normalizePhoneInput(rawPhone, country);
    if (!normalized || normalized === currentValues.celular) return currentValues;
    const nextValues = { ...currentValues, celular: normalized };
    valuesRef.current = nextValues;
    setValues(nextValues);
    return nextValues;
  };

  const visibleInput = (key: string, stepValues: Record<string, string> = valuesRef.current) => {
    if (key === 'generoOtra') return stepValues.genero === 'Otra';
    if (key === 'convenioWordpressId') return stepValues.tieneConvenio === 'Si';
    if (key === 'posgradoCual') return stepValues.posgradoFlacso === 'Si';
    if (key === 'paisEmisorDocumento') return stepValues.tipoDocumento !== 'cedula_uruguaya';
    if (key === 'fuenteDetalle') return Boolean(getChannelDetailConfig(stepValues.fuente));
    return true;
  };

  const validateStep = (
    stepToValidate: FormStepDefinition,
    stepValues: Record<string, string> = valuesRef.current,
  ): Record<string, string> => {
    const errors: Record<string, string> = {};

    // Get inputs for step
    const stepInputs = form.inputs.filter((i) => {
      if (i.stepId) return i.stepId === stepToValidate.id;
      // Fallback grouping by step id
      if (stepToValidate.id === 'personal' || steps.length <= 2) {
        if (['nombre', 'nombre1', 'nombre2', 'apellido', 'apellido1', 'apellido2', 'fechaNacimiento', 'tipoDocumento', 'documento', 'paisEmisorDocumento', 'genero', 'generoOtra', 'etnia', 'paisNacimiento'].includes(i.key)) {
          return true;
        }
      }
      if (stepToValidate.id === 'contacto') {
        return ['paisResidencia', 'ciudadResidencia', 'domicilio', 'celular', 'telefono', 'email', 'emailConfirmacion', 'ocupacion'].includes(i.key);
      }
      if (stepToValidate.id === 'academico') {
        return ['estudios', 'posgradoFlacso', 'posgradoCual', 'lenguas', 'orientacion', 'mencion', 'tituloDenominacion', 'sinTituloActual'].includes(i.key);
      }
      if (stepToValidate.id === 'declaracion') {
        return ['tieneConvenio', 'convenioWordpressId', 'fuente', 'fuenteDetalle', 'fuenteOtros', 'apoyosAccesibilidad', 'aceptaDifusion', 'aceptaComunicaciones'].includes(i.key);
      }
      return steps.findIndex((s) => s.id === stepToValidate.id) === 0;
    });

    for (const input of stepInputs) {
      if (input.key === 'tituloDenominacion' || input.key === 'sinTituloActual') continue;
      if (!visibleInput(input.key, stepValues)) continue;
      if (input.required && !(stepValues[input.key] || '').trim()) {
        errors[input.key] = `El campo ${input.label} es obligatorio.`;
      }
    }

    // Conditional validations by step
    if (stepToValidate.id === 'personal') {
      if (stepValues.genero === 'Otra' && !(stepValues.generoOtra || '').trim()) {
        errors.generoOtra = 'Debe especificar su identidad de género.';
      }
      if (stepValues.tipoDocumento && stepValues.tipoDocumento !== 'cedula_uruguaya' && !(stepValues.paisEmisorDocumento || '').trim()) {
        errors.paisEmisorDocumento = 'Debe especificar el país emisor del documento.';
      }
    }

    if (stepToValidate.id === 'academico') {
      if (stepValues.posgradoFlacso === 'Si' && !(stepValues.posgradoCual || '').trim()) {
        errors.posgradoCual = 'Debe especificar qué posgrado cursó en FLACSO.';
      }
      const lenguasRaw = (stepValues.lenguas || '').trim();
      if (lenguasRaw) {
        const parsedLenguas = parseLenguasValue(lenguasRaw);
        if (parsedLenguas.invalidTokens.length > 0) {
          errors.lenguas = 'Seleccioná opciones válidas de lengua.';
        } else if (parsedLenguas.selected.includes(LANGUAGE_NONE_OPTION) && (parsedLenguas.selected.length > 1 || parsedLenguas.hasOther)) {
          errors.lenguas = 'No podés combinar «Ninguna» con otras lenguas.';
        } else if (parsedLenguas.hasOther && !parsedLenguas.otherText) {
          errors.lenguas = 'Indicá cuál otra lengua podés leer.';
        } else if (!parsedLenguas.hasOther && parsedLenguas.selected.length === 0) {
          errors.lenguas = 'Seleccioná al menos una opción de lengua.';
        }
      }
    }

    if (stepToValidate.id === 'orientacion') {
      const hasOrientations = form.inputs.some((input) => input.key === 'orientacion') && (form.orientations ?? []).length > 0;
      const orientacionVal = stepValues.orientacion?.trim();
      if (hasOrientations) {
        if (!orientacionVal) {
          errors.orientacion = 'Debes seleccionar una orientación.';
        } else if (!(form.orientations ?? []).includes(orientacionVal)) {
          errors.orientacion = 'La orientación seleccionada no es válida.';
        }
      }
      const hasMentions = (form.mentions ?? []).length > 0;
      const mencionVal = stepValues.mencion?.trim();
      if (hasMentions && mencionVal && !(form.mentions ?? []).includes(mencionVal)) {
        errors.mencion = 'La mención seleccionada no es válida.';
      }
    }

    if (stepToValidate.id === 'declaracion') {
      if (stepValues.tieneConvenio === 'Si' && !(stepValues.convenioWordpressId || '').trim()) {
        errors.convenioWordpressId = 'Debe seleccionar el convenio correspondiente.';
      }
      const detailConfig = getChannelDetailConfig(stepValues.fuente);
      const fuenteDetalle = (stepValues.fuenteDetalle || '').trim();
      if (detailConfig?.required && !fuenteDetalle) {
        errors.fuenteDetalle = 'Indicá cuál fue el medio por el que conociste esta propuesta.';
      } else if (
        stepValues.fuente === 'Recomendacion' &&
        fuenteDetalle &&
        !(RECOMMENDATION_DETAIL_OPTIONS as readonly string[]).includes(fuenteDetalle)
      ) {
        errors.fuenteDetalle = 'La opción de recomendación seleccionada no es válida.';
      }
    }

    // Get documents for step
    const stepDocs = (form.documents ?? []).filter((d) => {
      if (d.stepId) return d.stepId === stepToValidate.id;
      return stepToValidate.id === 'documentos';
    });

    const titleDoc = stepDocs.find((doc) => doc.key === 'titulo');
    if (titleDoc) {
      const isSinTitulo = stepValues.sinTituloActual === 'Si' || stepValues.sinTituloActual === 'true';
      if (!isSinTitulo) {
        if (!(stepValues.tituloDenominacion || '').trim()) {
          errors.tituloDenominacion = 'El campo Denominación del título es obligatorio.';
        }
        if (!files.some((f) => f.fieldKey === 'titulo')) {
          errors.titulo = 'El documento Título de grado o terciario es obligatorio.';
        }
      }
    }

    for (const doc of stepDocs) {
      if (doc.key === 'titulo') continue;
      if (doc.alternative?.kind === 'defer') {
        const isDeferred = stepValues[doc.alternative.valueKey] === 'Si';
        if (!isDeferred && !files.some((f) => f.fieldKey === doc.key)) {
          errors[doc.key] = `El documento ${doc.label} es obligatorio.`;
        }
      } else if (doc.required && !files.some((f) => f.fieldKey === doc.key)) {
        errors[doc.key] = `El documento ${doc.label} es obligatorio.`;
      }
    }

    return errors;
  };

  const validateCurrentStep = (stepValues: Record<string, string> = valuesRef.current): boolean => {
    const errs = validateStep(currentStep, stepValues);
    if (Object.keys(errs).length > 0) {
      trackFormError('VALIDATION_ERROR', Object.keys(errs)[0]);
      setClientErrors(errs);
      setSummaryVisible(true);
      return false;
    }
    setClientErrors({});
    setSummaryVisible(false);
    return true;
  };

  // Al salir de un campo se valida solo ese campo, para avisar en el momento y no al final del paso.
  const handleBlurField = (key: string) => {
    const message = validateStep(currentStep)[key];
    setClientErrors((prev) => {
      if (message) return prev[key] === message ? prev : { ...prev, [key]: message };
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const validateAllSteps = (stepValues: Record<string, string> = valuesRef.current): boolean => {
    let allErrors: Record<string, string> = {};
    let firstErrorIndex = -1;

    steps.forEach((step, idx) => {
      const stepErrs = validateStep(step, stepValues);
      if (Object.keys(stepErrs).length > 0) {
        allErrors = { ...allErrors, ...stepErrs };
        if (firstErrorIndex === -1) {
          firstErrorIndex = idx;
        }
      }
    });

    if (firstErrorIndex !== -1) {
      trackFormError('VALIDATION_ERROR', Object.keys(allErrors)[0]);
      setClientErrors(allErrors);
      setSummaryVisible(true);
      setCurrentStepIndex(firstErrorIndex);
      setIsReviewing(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return false;
    }

    setClientErrors({});
    return true;
  };

  const handleNext = () => {
    if (!form.registrationOpen) return;
    if (activeUploadsRef.current > 0) return;
    const nextValues = normalizePendingPhoneBeforeSubmit();
    if (!validateCurrentStep(nextValues)) return;
    const nextIdx = currentStepIndex + 1;
    if (nextIdx < steps.length) {
      trackFormStepComplete(currentStepIndex + 1, currentStep.title);
      setSummaryVisible(false);
      setCurrentStepIndex(nextIdx);
      setHighestStepReached((prev) => Math.max(prev, nextIdx));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleBack = () => {
    if (activeUploadsRef.current > 0) return;
    if (currentStepIndex > 0) {
      setSummaryVisible(false);
      setCurrentStepIndex(currentStepIndex - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleStepClick = (index: number) => {
    if (activeUploadsRef.current > 0) return;
    normalizePendingPhoneBeforeSubmit();
    if (index <= highestStepReached) {
      setSummaryVisible(false);
      setIsReviewing(false);
      setCurrentStepIndex(index);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleReview = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!form.registrationOpen) return;
    if (activeUploadsRef.current > 0) return;
    const nextValues = normalizePendingPhoneBeforeSubmit();
    if (!validateCurrentStep(nextValues)) return;
    setIsReviewing(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleEditStep = (stepIndex: number) => {
    if (activeUploadsRef.current > 0) return;
    setIsReviewing(false);
    setCurrentStepIndex(stepIndex);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFinalConfirm = async () => {
    if (activeUploadsRef.current > 0) return;
    const finalValues = normalizePendingPhoneBeforeSubmit();
    if (!validateAllSteps(finalValues)) return;
    if (!form.registrationOpen) return;
    await onSubmit(finalValues, files);
  };

  const activeServerErrors: Record<string, string[]> = {};
  for (const [key, msgs] of Object.entries(serverErrors)) {
    if (!dismissedServerErrors.has(key) && msgs.length > 0) {
      activeServerErrors[key] = msgs;
    }
  }

  // Combine errors
  const errors: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(clientErrors)) errors[k] = v;
  for (const [k, v] of Object.entries(activeServerErrors)) errors[k] = v.join(', ');

  // Inputs and documents for current step
  const currentStepInputs = form.inputs.filter((i) => {
    if (i.stepId) return i.stepId === currentStep.id;
    if (currentStep.id === 'personal' || steps.length <= 2) {
      if (['nombre', 'nombre1', 'nombre2', 'apellido', 'apellido1', 'apellido2', 'fechaNacimiento', 'tipoDocumento', 'documento', 'paisEmisorDocumento', 'genero', 'generoOtra', 'etnia', 'paisNacimiento'].includes(i.key)) {
        return true;
      }
    }
    if (currentStep.id === 'contacto') {
      return ['paisResidencia', 'ciudadResidencia', 'domicilio', 'celular', 'telefono', 'email', 'emailConfirmacion', 'ocupacion'].includes(i.key);
    }
    if (currentStep.id === 'academico') {
      return ['estudios', 'posgradoFlacso', 'posgradoCual', 'lenguas', 'orientacion', 'mencion', 'tituloDenominacion', 'sinTituloActual'].includes(i.key);
    }
    if (currentStep.id === 'declaracion') {
      return ['tieneConvenio', 'convenioWordpressId', 'fuente', 'fuenteDetalle', 'fuenteOtros', 'apoyosAccesibilidad', 'aceptaDifusion', 'aceptaComunicaciones'].includes(i.key);
    }
    return currentStepIndex === 0;
  });

  const currentStepDocs = (form.documents ?? []).filter((d) => {
    if (d.stepId) return d.stepId === currentStep.id;
    return currentStep.id === 'documentos';
  });

  const currentStepOrderedKeys = [
    ...new Set([
      ...currentStepInputs.map((input) => input.key),
      ...currentStepDocs.map((document) => document.key),
      ...(currentStepDocs.some((doc) => doc.key === 'titulo') ? ['tituloDenominacion'] : []),
    ]),
  ];
  const currentStepHasServerErrors = currentStepOrderedKeys.some((key) => Boolean(activeServerErrors[key]));

  const isFinalStep = currentStepIndex === steps.length - 1;
  const closedNotice = !form.registrationOpen ? (
    <div className="page-notice" role="alert">
      <div>
        <h2>Preinscripción cerrada</h2>
        <p>Las preinscripciones para esta propuesta no se encuentran abiertas en este momento.</p>
      </div>
    </div>
  ) : null;
  const uploadNotice = hasActiveUploads ? (
    <div className="wizard-upload-notice" role="status" aria-live="polite">
      {activeUploads === 1
        ? 'Subiendo 1 archivo. Esperá a que termine antes de continuar.'
        : `Subiendo ${activeUploads} archivos. Esperá a que terminen antes de continuar.`}
    </div>
  ) : null;

  if (isSubmitting) {
    return <PreinscriptionLoadingOverlay />;
  }

  if (!hasStarted) {
    return (
      <div className="preinscription-wizard">
        {closedNotice}
        <PreinscriptionStartCard
          title={form.title}
          documentSummary={(form.documents ?? []).map((document) => ({
            label: document.label,
            required: document.required,
            helpText: document.helpText,
          }))}
          nextSteps={form.offerType === 'maestria' ? MAESTRIA_NEXT_STEPS : undefined}
          languageNotice={form.offerType === 'maestria' ? LANGUAGE_NOTICE : undefined}
          sectionCount={steps.length}
          onStart={() => { if (form.registrationOpen) { trackFormBegin(); setHasStarted(true); } }}
          disabled={isSubmitting || !form.registrationOpen}
        />
        <FormHelp />
      </div>
    );
  }

  return (
    <div className="preinscription-wizard">
      {closedNotice}
      <WizardProgress
        steps={steps}
        currentStepIndex={currentStepIndex}
        highestStepReached={highestStepReached}
        onStepClick={handleStepClick}
        disabled={isSubmitting || hasActiveUploads}
      />

      {isReviewing ? (
        <div className="form-step-card">
          <PreinscriptionSummary
            form={form}
            values={values}
            files={files}
            onEditStep={handleEditStep}
            onConfirm={handleFinalConfirm}
            disabled={isSubmitting || !form.registrationOpen || hasActiveUploads}
          />
          {uploadNotice}
          {activeServerErrors._form && (
            <div className="form-alert" style={{ marginTop: '1rem', marginBottom: 0 }} role="alert">
              {activeServerErrors._form.join(', ')}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={isFinalStep ? handleReview : (e) => { e.preventDefault(); handleNext(); }}>
          <FormErrorSummary
            errors={summaryVisible || currentStepHasServerErrors ? errors : {}}
            orderedKeys={currentStepOrderedKeys}
            onSelectField={(key) => {
              const element = document.getElementById(`input-${key}`) ?? document.getElementById(`file-${key}`);
              element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              element?.focus();
            }}
          />
          <div className="form-step-card">
            <FormStep
              step={currentStep}
              inputs={currentStepInputs}
              documents={currentStepDocs}
              values={values}
              allInputs={form.inputs}
              allDocuments={form.documents ?? []}
              errors={errors}
              disabled={isSubmitting || !form.registrationOpen}
              onChange={handleInputChange}
              onBlurField={handleBlurField}
              files={files}
              onUpload={trackedUpload}
              onFileToken={handleFileToken}
              onRemoveToken={handleRemoveToken}
              orientations={form.orientations ?? []}
              mentions={form.mentions ?? []}
              agreements={form.agreements ?? []}
            />
          </div>

          {activeServerErrors._form && (
            <div className="form-alert" style={{ marginTop: '1rem' }} role="alert">
              {activeServerErrors._form.join(', ')}
            </div>
          )}

          {uploadNotice}

          <MobileWizardNavigation
            canGoBack={currentStepIndex > 0 && !hasActiveUploads}
            hasPreviousStep={currentStepIndex > 0}
            canContinue={form.registrationOpen && !hasActiveUploads}
            isFinalStep={isFinalStep}
            isSubmitting={isSubmitting}
            onBack={handleBack}
            onContinue={isFinalStep ? handleReview : handleNext}
            continueLabel={isFinalStep ? 'Revisar datos' : 'Siguiente'}
          />
        </form>
      )}
      <FormHelp />
    </div>
  );
};
