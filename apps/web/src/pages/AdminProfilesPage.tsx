import React, { useState, useEffect } from 'react';
import { apiClient, ApiError } from '../api/client.js';
import { AdminDriveSettingsCard } from '../components/AdminDriveSettingsCard.js';
import { AdminSpreadsheetSettingsCard } from '../components/AdminSpreadsheetSettingsCard.js';
import { AdminNotificationsSettingsCard } from '../components/AdminNotificationsSettingsCard.js';
import { AdminMauticSettingsCard } from '../components/AdminMauticSettingsCard.js';
import { AdminRecaptchaSettingsCard } from '../components/AdminRecaptchaSettingsCard.js';
import { AdminAdminsSettingsCard } from '../components/AdminAdminsSettingsCard.js';
import { AdminRecoverySettingsCard } from '../components/AdminRecoverySettingsCard.js';
import { AdminCampaignTrackingCard } from '../components/AdminCampaignTrackingCard.js';
import { AdminMarketingTrackingCard } from '../components/AdminMarketingTrackingCard.js';
import { AdminFailedSubmissionsCard } from '../components/AdminFailedSubmissionsCard.js';
import './admin-responsive.css';

interface AdminProfilesPageProps {
  onRequireLogin: () => void;
  onLogout: () => void;
}

export const AdminProfilesPage: React.FC<AdminProfilesPageProps> = ({
  onRequireLogin,
  onLogout,
}) => {
  const [activeSection, setActiveSection] = useState<'profiles' | 'drive' | 'spreadsheets' | 'notifications' | 'recovery' | 'security' | 'marketing'>('profiles');
  const [adminUser, setAdminUser] = useState<any>(null);
  const [csrfToken, setCsrfToken] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // Check admin session
  useEffect(() => {
    let mounted = true;
    apiClient
      .getAdminMe()
      .then((data) => {
        if (mounted) {
          setAdminUser(data.user);
          setCsrfToken(data.csrfToken);
        }
      })
      .catch((err) => {
        if (mounted) {
          if (err instanceof ApiError && err.status === 401) {
            onRequireLogin();
          } else {
            setError('Error al verificar sesión administrativa.');
          }
        }
      });

    return () => {
      mounted = false;
    };
  }, [onRequireLogin]);

  const handleLogout = async () => {
    await apiClient.adminLogout(csrfToken);
    onLogout();
  };

  if (!adminUser) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-500">Verificando sesión administrativa...</p>
      </div>
    );
  }

  return (
    <div className="admin-page max-w-5xl mx-auto py-8 px-4">
      {/* Top Bar */}
      <div className="admin-page-header flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-gray-200 mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Administración de Preinscripciones</h1>
          <p className="text-sm text-gray-600">
            Configuración del sistema, almacenamiento Google Drive y planillas por oferta.
          </p>
        </div>

        <div className="admin-page-user flex items-center gap-4">
          <div className="text-right">
            <span className="block text-sm font-medium text-gray-900">{adminUser.name}</span>
            <span className="block text-xs text-gray-500">{adminUser.email}</span>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="px-3 py-1.5 border border-gray-300 rounded text-xs font-medium text-gray-700 hover:bg-gray-50 transition-colors"
          >
            Cerrar sesión
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-6 p-4 rounded-md bg-red-50 border border-red-200 text-red-800 text-sm">
          {error}
        </div>
      )}

      {/* Main Section Navigation */}
      <div className="admin-section-tabs flex gap-2 border-b border-gray-200 mb-6" role="tablist" aria-label="Secciones de administración">
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'profiles'}
          onClick={() => setActiveSection('profiles')}
          className={`admin-section-tab px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeSection === 'profiles'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          📋 Formularios Canónicos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'drive'}
          onClick={() => setActiveSection('drive')}
          className={`admin-section-tab px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeSection === 'drive'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          📁 Almacenamiento Google Drive
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'spreadsheets'}
          onClick={() => setActiveSection('spreadsheets')}
          className={`admin-section-tab px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeSection === 'spreadsheets'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          📊 Planillas por oferta
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'notifications'}
          onClick={() => setActiveSection('notifications')}
          className={`admin-section-tab px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeSection === 'notifications'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          ✉️ Notificaciones SMTP
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'recovery'}
          onClick={() => setActiveSection('recovery')}
          className={`admin-section-tab px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeSection === 'recovery'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          🛡️ Recuperación y Alertas
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'marketing'}
          onClick={() => setActiveSection('marketing')}
          className={`admin-section-tab px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeSection === 'marketing'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Marketing
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'security'}
          onClick={() => setActiveSection('security')}
          className={`admin-section-tab px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeSection === 'security'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          🔒 Seguridad
        </button>
      </div>

      <div className="admin-section-content">
      {activeSection === 'drive' ? (
        <AdminDriveSettingsCard csrfToken={csrfToken} />
      ) : activeSection === 'spreadsheets' ? (
        <AdminSpreadsheetSettingsCard csrfToken={csrfToken} />
      ) : activeSection === 'notifications' ? (
        <div className="space-y-8">
          <AdminNotificationsSettingsCard csrfToken={csrfToken} />
          <AdminMauticSettingsCard csrfToken={csrfToken} />
        </div>
      ) : activeSection === 'security' ? (
        <div className="space-y-8">
          <AdminAdminsSettingsCard csrfToken={csrfToken} onUnauthorized={onRequireLogin} />
          <AdminRecaptchaSettingsCard csrfToken={csrfToken} />
          <AdminCampaignTrackingCard />
        </div>
      ) : activeSection === 'marketing' ? (
        <div className="space-y-8">
          <AdminMarketingTrackingCard csrfToken={csrfToken} onUnauthorized={onRequireLogin} />
        </div>
      ) : activeSection === 'recovery' ? (
        <div className="space-y-8">
          <AdminFailedSubmissionsCard csrfToken={csrfToken} />
          <AdminRecoverySettingsCard csrfToken={csrfToken} />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-6 shadow-sm">
            <h2 className="text-lg font-bold text-blue-900 mb-2">
              Formularios Canónicos Activos (canonical-v3)
            </h2>
            <p className="text-sm text-blue-800 mb-4 leading-relaxed">
              La plataforma utiliza una definición canónica unificada y declarativa en código TypeScript. Los perfiles dinámicos y editables han sido reemplazados para garantizar estabilidad, consistencia y trazabilidad. Los cambios de formulario se realizan mediante revisiones de código y despliegues controlados.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-blue-900 mt-4 pt-4 border-t border-blue-200">
              <div>
                <h3 className="font-semibold mb-1">Estructura unificada (5 pasos; 6 si incluye mención)</h3>
                <ol className="list-decimal list-inside space-y-1 text-blue-800">
                  <li>Datos personales y demográficos</li>
                  <li>Residencia y contacto (incluye ciudad de residencia)</li>
                  <li>Trayectoria académica (incluye lenguas extranjeras)</li>
                  <li>Documentación requerida</li>
                  <li>Convenios, canales de difusión, apoyos de accesibilidad y declaraciones</li>
                </ol>
              </div>
              <div>
                <h3 className="font-semibold mb-1">Documentación</h3>
                <ul className="list-disc list-inside space-y-1 text-blue-800">
                  <li>Base obligatoria: Cédula/documento, CV, Título y Carta de motivación (con textos de ayuda por documento).</li>
                  <li>Maestrías: solicitan dos cartas de recomendación adicionales (obligatorias), copia legalizada del título (o entrega posterior) y muestran los pasos del proceso de admisión.</li>
                  <li>Las menciones y los convenios se obtienen automáticamente desde WordPress.</li>
                  <li>Los apoyos de accesibilidad se registran solo en la planilla y en la base de datos (excluidos de correos y exportaciones).</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
