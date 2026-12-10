import { useEffect, useState, type FormEvent } from 'react';
import { apiClient, ApiError, type AdminTrackingSettings, type AdminTrackingSettingsSources } from '../api/client.js';

interface TrackingInputValues {
  metaPixelId: string;
  metaTestEventCode: string;
  ga4MeasurementId: string;
}

interface AdminMarketingTrackingCardProps {
  csrfToken: string;
  onUnauthorized?: () => void;
}

const inputClass = 'min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

function sourceLabel(source: AdminTrackingSettingsSources['meta'], isIdValid: boolean): string {
  if (source !== 'sin_configurar' && !isIdValid) return 'El ID configurado no tiene el formato esperado; no se envían eventos.';
  if (source === 'panel') return 'Hay valores guardados en el panel; los restantes mantienen el valor del servidor.';
  if (source === 'servidor') return 'Todavía se usa el valor del servidor.';
  return 'Sin configurar: no se envían eventos.';
}

export function AdminMarketingTrackingCard({ csrfToken, onUnauthorized }: AdminMarketingTrackingCardProps) {
  const [settings, setSettings] = useState<AdminTrackingSettings | null>(null);
  const [sources, setSources] = useState<AdminTrackingSettingsSources | null>(null);
  const [savedInputs, setSavedInputs] = useState<TrackingInputValues | null>(null);
  const [metaPixelId, setMetaPixelId] = useState('');
  const [metaAccessToken, setMetaAccessToken] = useState('');
  const [metaTestEventCode, setMetaTestEventCode] = useState('');
  const [ga4MeasurementId, setGa4MeasurementId] = useState('');
  const [ga4ApiSecret, setGa4ApiSecret] = useState('');
  const [replaceMetaToken, setReplaceMetaToken] = useState(false);
  const [replaceGa4Secret, setReplaceGa4Secret] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<'meta' | 'ga4' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const apply = (tracking: AdminTrackingSettings, nextSources: AdminTrackingSettingsSources) => {
    const nextInputs = {
      metaPixelId: tracking.meta.pixelId,
      metaTestEventCode: tracking.meta.testEventCode,
      ga4MeasurementId: tracking.ga4.measurementId,
    };
    setSettings(tracking);
    setSources(nextSources);
    setSavedInputs(nextInputs);
    setMetaPixelId(nextInputs.metaPixelId);
    setMetaAccessToken('');
    setMetaTestEventCode(nextInputs.metaTestEventCode);
    setGa4MeasurementId(nextInputs.ga4MeasurementId);
    setGa4ApiSecret('');
    setReplaceMetaToken(false);
    setReplaceGa4Secret(false);
  };

  const load = () => {
    setLoading(true);
    setError(null);
    apiClient.getTrackingSettings()
      .then((result) => apply(result.tracking, result.sources))
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) onUnauthorized?.();
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar la configuración de Meta y GA4.');
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const hasChanges = Boolean(savedInputs && (
    metaPixelId !== savedInputs.metaPixelId
    || metaTestEventCode !== savedInputs.metaTestEventCode
    || ga4MeasurementId !== savedInputs.ga4MeasurementId
    || Boolean(metaAccessToken.trim())
    || Boolean(ga4ApiSecret.trim())
  ));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!savedInputs || !hasChanges) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiClient.updateTrackingSettings(csrfToken, {
        ...(metaPixelId !== savedInputs.metaPixelId ? { metaPixelId } : {}),
        ...(metaTestEventCode !== savedInputs.metaTestEventCode ? { metaTestEventCode } : {}),
        ...(ga4MeasurementId !== savedInputs.ga4MeasurementId ? { ga4MeasurementId } : {}),
        ...(metaAccessToken.trim() ? { metaAccessToken: metaAccessToken.trim() } : {}),
        ...(ga4ApiSecret.trim() ? { ga4ApiSecret: ga4ApiSecret.trim() } : {}),
      });
      apply(result.tracking, result.sources);
      setNotice('Configuración guardada. Se aplica sin reiniciar el servidor.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onUnauthorized?.();
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar la configuración.');
    } finally {
      setSaving(false);
    }
  };

  const test = async (provider: 'meta' | 'ga4') => {
    setTesting(provider);
    setError(null);
    setNotice(null);
    try {
      const result = provider === 'meta'
        ? await apiClient.testMetaTracking(csrfToken)
        : await apiClient.testGa4Tracking(csrfToken);
      setNotice(result.message);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) onUnauthorized?.();
      setError(err instanceof ApiError ? err.message : `No se pudo probar ${provider === 'meta' ? 'Meta' : 'GA4'}.`);
    } finally {
      setTesting(null);
    }
  };

  const discard = () => {
    if (settings && sources) apply(settings, sources);
    setError(null);
    setNotice(null);
  };

  if (loading) {
    return <div role="status" className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-500">Cargando configuración de Meta y GA4…</div>;
  }

  if (!settings || !sources || !savedInputs) {
    return (
      <section className="mb-8 rounded-xl border border-gray-200 bg-white p-6" aria-labelledby="marketing-tracking-title">
        <h2 id="marketing-tracking-title" className="text-lg font-bold text-gray-900">Medición de Meta y GA4</h2>
        <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error ?? 'No se pudo cargar la configuración de seguimiento.'}
        </p>
        <button type="button" onClick={load} className="mt-4 min-h-11 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800">
          Reintentar
        </button>
      </section>
    );
  }

  const metaReplacement = metaAccessToken.trim();
  const ga4Replacement = ga4ApiSecret.trim();
  const metaPixelIdValid = /^\d+$/.test(metaPixelId);
  const ga4MeasurementIdValid = /^G-[A-Z0-9]+$/.test(ga4MeasurementId);
  const replacementLabel = [
    metaReplacement ? 'token de Meta' : '',
    ga4Replacement ? 'secreto de GA4' : '',
  ].filter(Boolean).join(' y ');

  return (
    <section className="mb-8 rounded-xl border border-gray-200 bg-white p-6 shadow-sm" aria-labelledby="marketing-tracking-title">
      <header className="mb-5 border-b border-gray-200 pb-4">
        <h2 id="marketing-tracking-title" className="text-lg font-bold text-gray-900">Medición de Meta y GA4</h2>
        <p className="mt-1 text-sm text-gray-600">Configurá visitas, páginas vistas y conversiones. Los secretos se guardan cifrados y no se vuelven a mostrar.</p>
      </header>

      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

      <form onSubmit={save} className="space-y-6">
        <fieldset className="grid gap-4 border-b border-gray-100 pb-6 md:grid-cols-2">
          <legend className="mb-3 text-base font-semibold text-gray-900">Meta</legend>
          <label className="block text-sm text-gray-700">Pixel ID
            <input className={`${inputClass} mt-1 font-mono`} inputMode="numeric" autoComplete="off" maxLength={40} aria-invalid={metaPixelId !== '' && !metaPixelIdValid} aria-describedby="meta-pixel-id-hint" value={metaPixelId} onChange={(event) => setMetaPixelId(event.target.value)} />
            <span id="meta-pixel-id-hint" className="mt-1 block text-xs text-gray-600">Usá solo dígitos; un ID inválido no carga el píxel.</span>
          </label>
          <div className="text-sm text-gray-700">
            <label htmlFor="meta-capi-token" className="block">Token de Conversions API</label>
            {settings.meta.hasAccessToken && !replaceMetaToken ? (
              <div className="mt-1 flex min-h-11 items-center justify-between rounded-lg border border-gray-200 px-3">
                <span>Configurado · ••••••••</span>
                <button type="button" className="min-h-11 font-semibold text-blue-700 underline" onClick={() => setReplaceMetaToken(true)}>Reemplazar</button>
              </div>
            ) : (
              <>
                {settings.meta.hasAccessToken && replaceMetaToken && (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">
                    <span>Vas a sobrescribir el valor actual. Al guardar, el anterior se pierde.</span>
                    <button type="button" className="min-h-11 font-semibold underline" onClick={() => { setReplaceMetaToken(false); setMetaAccessToken(''); }}>Cancelar</button>
                  </div>
                )}
                <input id="meta-capi-token" className={`${inputClass} mt-1 font-mono`} type="password" autoComplete="new-password" value={metaAccessToken} onChange={(event) => setMetaAccessToken(event.target.value)} placeholder={settings.meta.hasAccessToken ? 'Ingresá el nuevo token' : 'Ingresá el token'} />
              </>
            )}
          </div>
          <label className="block text-sm text-gray-700">Código de «Probar eventos»
            <input className={`${inputClass} mt-1 font-mono`} autoComplete="off" value={metaTestEventCode} onChange={(event) => setMetaTestEventCode(event.target.value)} />
          </label>
          <p className="self-end text-sm text-gray-600">{sourceLabel(sources.meta, metaPixelIdValid)}</p>
          <button type="button" onClick={() => void test('meta')} disabled={saving || testing !== null || !settings.meta.hasAccessToken || !metaPixelIdValid || !metaTestEventCode} className="min-h-11 w-fit rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800 disabled:opacity-50">
            {testing === 'meta' ? 'Enviando…' : 'Enviar evento de prueba'}
          </button>
        </fieldset>

        <fieldset className="grid gap-4 border-b border-gray-100 pb-6 md:grid-cols-2">
          <legend className="mb-3 text-base font-semibold text-gray-900">Google Analytics 4</legend>
          <label className="block text-sm text-gray-700">ID de medición
            <input className={`${inputClass} mt-1 font-mono`} autoComplete="off" maxLength={32} aria-invalid={ga4MeasurementId !== '' && !ga4MeasurementIdValid} aria-describedby="ga4-measurement-id-hint" placeholder="G-XXXXXXXXXX" value={ga4MeasurementId} onChange={(event) => setGa4MeasurementId(event.target.value)} />
            <span id="ga4-measurement-id-hint" className="mt-1 block text-xs text-gray-600">Formato: G- seguido de letras o números.</span>
          </label>
          <div className="text-sm text-gray-700">
            <label htmlFor="ga4-api-secret" className="block">Secreto de API</label>
            {settings.ga4.hasApiSecret && !replaceGa4Secret ? (
              <div className="mt-1 flex min-h-11 items-center justify-between rounded-lg border border-gray-200 px-3">
                <span>Configurado · ••••••••</span>
                <button type="button" className="min-h-11 font-semibold text-blue-700 underline" onClick={() => setReplaceGa4Secret(true)}>Reemplazar</button>
              </div>
            ) : (
              <>
                {settings.ga4.hasApiSecret && replaceGa4Secret && (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="status">
                    <span>Vas a sobrescribir el valor actual. Al guardar, el anterior se pierde.</span>
                    <button type="button" className="min-h-11 font-semibold underline" onClick={() => { setReplaceGa4Secret(false); setGa4ApiSecret(''); }}>Cancelar</button>
                  </div>
                )}
                <input id="ga4-api-secret" className={`${inputClass} mt-1 font-mono`} type="password" autoComplete="new-password" value={ga4ApiSecret} onChange={(event) => setGa4ApiSecret(event.target.value)} placeholder={settings.ga4.hasApiSecret ? 'Ingresá el nuevo secreto' : 'Ingresá el secreto'} />
              </>
            )}
          </div>
          <p className="text-sm text-gray-600">{sourceLabel(sources.ga4, ga4MeasurementIdValid)}</p>
          <button type="button" onClick={() => void test('ga4')} disabled={saving || testing !== null || !settings.ga4.hasApiSecret || !ga4MeasurementIdValid} className="min-h-11 w-fit rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-800 disabled:opacity-50">
            {testing === 'ga4' ? 'Enviando…' : 'Enviar evento de prueba'}
          </button>
        </fieldset>

        <div className="flex flex-wrap justify-end gap-3 border-t border-gray-100 pt-4">
          {hasChanges && (
            <button type="button" onClick={discard} disabled={saving || testing !== null} className="min-h-11 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-50">
              Descartar cambios
            </button>
          )}
          <button type="submit" disabled={saving || testing !== null || !hasChanges} className="min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
            {saving ? 'Guardando…' : replacementLabel ? `Guardar (reemplaza ${replacementLabel})` : 'Guardar configuración'}
          </button>
        </div>
      </form>
    </section>
  );
}
