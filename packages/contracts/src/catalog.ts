export type AcademicTargetKind = 'academic_offer' | 'seminar';
export type OfferType = 'maestria' | 'especializacion' | 'diplomado' | 'diploma' | 'seminar';

export interface FormStepDefinition {
  id: string;
  title: string;
  order: number;
  description?: string;
}

export interface DocumentAlternative {
  kind: 'absence' | 'defer';
  valueKey: string;
  activeValue: 'Si';
  label: string;
}

export interface DocumentDefinition {
  key: string;
  label: string;
  required: boolean;
  position?: number;
  stepId?: string;
  maxFiles?: number;
  maxBytes?: number;
  acceptedMimeTypes?: string[];
  canDefer?: boolean;
  companionInputKey?: string;
  alternative?: DocumentAlternative;
  /** Ayuda breve para la persona que sube el documento. */
  helpText?: string;
}

export interface RegistrationWindow {
  from: string | null;
  until: string | null;
}

export type InputType = 'text' | 'email' | 'tel' | 'date' | 'select' | 'textarea' | 'checkbox' | 'checkbox_group';

export interface InputDefinition {
  key: string;
  label: string;
  type: InputType;
  required: boolean;
  position?: number;
  stepId?: string;
  placeholder?: string;
  helpText?: string;
  spreadsheetColumn?: string;
  optionsSource?: 'wordpress.orientaciones' | 'wordpress.menciones';
  condition?: 'always' | 'has_orientations' | 'has_mentions';
}

export interface WordPressTargetOffer {
  id: number;
  slug: string;
  name: string;
  /** Abreviación de la oferta: código estable para los tags de Mautic. */
  abbreviation?: string;
  type: string;
  orientations?: string[];
  mentions?: string[];
}

export interface WordPressTargetSeminar {
  id: number;
  slug: string;
  name: string;
  type: 'seminar';
}

export interface AgreementOption {
  id: string;
  label: string;
}

export type RegistrationAvailability = 'open' | 'closed' | 'conflict';

export interface AcademicTarget {
  id: string;
  kind: AcademicTargetKind;
  title: string;
  offerType?: string;
  /** "Correo de la Oferta Académica" en WordPress (puede tener varios destinatarios). */
  notificationEmails?: string[];
  registrationOpen: boolean;
  registrationAvailability?: RegistrationAvailability;
  registrationWindow?: RegistrationWindow;
  configRevision: string;
  wordpress?: {
    offerId?: number;
    cohortId?: number;
    seminarId?: number;
    editionId?: number;
  };
  offer?: WordPressTargetOffer;
  seminar?: WordPressTargetSeminar;
  cohort?: {
    number?: number | string;
    name?: string;
  };
  edition?: {
    number?: number | string;
    name?: string;
  };
  orientations: string[];
  mentions: string[];
  urls?: {
    public?: string;
    wordpress?: string;
    edit?: string;
    legacyRegistration?: string;
  };
}

export interface FormDefinition {
  targetId: string;
  kind: AcademicTargetKind;
  title: string;
  offerType: string;
  /** Código de medición (slug de Mautic) de la oferta o seminario; une GA4 de WordPress y de esta app. */
  offerCode?: string;
  profileVersionId: string;
  effectiveRevision: string;
  registrationOpen: boolean;
  configRevision: string;
  steps: FormStepDefinition[];
  inputs: InputDefinition[];
  documents: DocumentDefinition[];
  orientations: string[];
  mentions: string[];
  agreements?: AgreementOption[];
  recommendationLettersCount?: number;
}

export type DiagnosticStatus = 'operational' | 'closed' | 'incompatible';

export interface DiagnosticTarget {
  id: string;
  kind: AcademicTargetKind;
  title: string;
  offerType?: string;
  registrationOpen: boolean;
  registrationAvailability?: RegistrationAvailability;
  configRevision: string;
  status: DiagnosticStatus;
  issues: string[];
  urls?: {
    public?: string;
    wordpress?: string;
    edit?: string;
    legacyRegistration?: string;
  };
}
