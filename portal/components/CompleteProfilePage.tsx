import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, CheckCircle2, AlertTriangle, Upload, X, FileText } from 'lucide-react';
import { api } from '../services/api';
import NeelaLogo from './NeelaLogo';

const inputCls =
  'w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none text-sm bg-white';

const EMPTY = {
  dateOfBirth: '', currentAddress: '', currentEmployer: '', jobTitle: '', monthlyIncome: '',
  emergencyContactName: '', emergencyContactRelationship: '', emergencyContactPhone: '',
  otherOccupants: '', hasPets: false, petCount: '', petsWhich: '', vehicles: '', additionalNotes: '',
};

type ExistingFile = { filename?: string; url?: string; path?: string };

const toDateInputValue = (raw: unknown): string => {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const us = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (us) {
    const [, m, d, y] = us;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return '';
};

const Row: React.FC<{ label: string; children: React.ReactNode; full?: boolean; hint?: string }> = ({
  label, children, full, hint,
}) => (
  <div className={full ? 'sm:col-span-2' : ''}>
    <label className="block text-xs font-medium text-slate-600 mb-1">
      {label}
      {hint ? <span className="ml-1 font-normal text-slate-400">({hint})</span> : null}
    </label>
    {children}
  </div>
);

const CompleteProfilePage: React.FC = () => {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<any>(null);
  const [phone, setPhone] = useState('');
  const [d, setD] = useState<typeof EMPTY>(EMPTY);
  const [existingIds, setExistingIds] = useState<ExistingFile[]>([]);
  const [idFiles, setIdFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('This link is missing its token.');
      setLoading(false);
      return;
    }
    api.getTenantProfileByToken(token)
      .then(res => {
        setInfo(res);
        setPhone(res.phone || '');
        const det = res.details || {};
        setD({
          ...EMPTY,
          dateOfBirth: toDateInputValue(det.dateOfBirth),
          currentAddress: String(det.currentAddress || ''),
          currentEmployer: String(det.currentEmployer || ''),
          jobTitle: String(det.jobTitle || ''),
          monthlyIncome: det.monthlyIncome != null && det.monthlyIncome !== '' ? String(det.monthlyIncome) : '',
          emergencyContactName: String(det.emergencyContactName || ''),
          emergencyContactRelationship: String(det.emergencyContactRelationship || ''),
          emergencyContactPhone: String(det.emergencyContactPhone || ''),
          otherOccupants: String(det.otherOccupants || ''),
          hasPets: !!det.hasPets,
          petCount: String(det.petCount || ''),
          petsWhich: String(det.petsWhich || ''),
          vehicles: String(det.vehicles || ''),
          additionalNotes: String(det.additionalNotes || ''),
        });
        setExistingIds(Array.isArray(res.photo_id_files) ? res.photo_id_files : []);
      })
      .catch(e => setError(e instanceof Error ? e.message : 'This link is invalid or has expired.'))
      .finally(() => setLoading(false));
  }, [token]);

  const set = (k: keyof typeof EMPTY, v: any) => setD(prev => ({ ...prev, [k]: v }));

  const hasApplicationPrefill = useMemo(() => {
    if (!info?.details) return false;
    const det = info.details;
    return Boolean(
      det.dateOfBirth ||
      det.currentEmployer ||
      det.monthlyIncome ||
      det.emergencyContactName ||
      det.currentAddress ||
      (Array.isArray(info.photo_id_files) && info.photo_id_files.length > 0)
    );
  }, [info]);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.submitTenantProfileByToken(
        token,
        {
          phone,
          details: {
            ...d,
            monthlyIncome: parseFloat(String(d.monthlyIncome).replace(/[^0-9.]/g, '')) || 0,
            petCount: d.hasPets ? d.petCount : '',
            petsWhich: d.hasPets ? d.petsWhich : '',
          },
        },
        idFiles,
      );
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save your details');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-slate-50 py-6 sm:py-8 px-3 sm:px-4 overflow-x-clip">
      <div className="max-w-2xl mx-auto">
        <div className="flex justify-center mb-6"><NeelaLogo /></div>
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-8">
          {loading ? (
            <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-indigo-600 animate-spin" /></div>
          ) : saved ? (
            <div className="text-center py-12">
              <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto mb-4" />
              <h2 className="text-xl font-bold text-slate-800">Thank you!</h2>
              <p className="text-slate-600 mt-2">Your details have been saved. You can close this page.</p>
            </div>
          ) : !info ? (
            <div className="text-center py-12">
              <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto mb-4" />
              <p className="text-slate-700 font-medium">{error}</p>
            </div>
          ) : (
            <>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-800">
                {hasApplicationPrefill ? 'Finish your resident profile' : 'Finish your resident profile'}
              </h1>
              <p className="text-sm text-slate-500 mt-1 break-words">
                {info.name} · {info.property_unit}
              </p>
              {hasApplicationPrefill && (
                <p className="mt-3 text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  We pulled what we still have from your application (including any photo ID on file).
                  Empty fields were not saved on your resident record — please fill those in, then save.
                </p>
              )}
              {error && <div className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-sm">{error}</div>}

              <div className="mt-6 space-y-6">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 mb-3">Personal</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Row label="Email"><input className={`${inputCls} bg-slate-100`} value={info.email} disabled /></Row>
                    <Row label="Phone"><input type="tel" className={inputCls} value={phone} onChange={e => setPhone(e.target.value)} /></Row>
                    <Row label="Date of birth"><input type="date" className={inputCls} value={d.dateOfBirth} onChange={e => set('dateOfBirth', e.target.value)} /></Row>
                    <Row label="Current address" full>
                      <input className={inputCls} value={d.currentAddress} onChange={e => set('currentAddress', e.target.value)} />
                    </Row>
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-800 mb-3">Photo ID</h3>
                  {existingIds.length > 0 && (
                    <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-xs font-semibold text-emerald-800 mb-2">Already on file from your application</p>
                      <ul className="space-y-1.5">
                        {existingIds.map((file, i) => (
                          <li key={`${file.filename || file.path || i}`} className="flex items-center gap-2 text-sm text-emerald-900">
                            <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span className="truncate min-w-0">{file.filename || 'Photo ID'}</span>
                            {file.url ? (
                              <a href={file.url} target="_blank" rel="noreferrer" className="ml-auto text-xs font-medium text-emerald-700 underline shrink-0">
                                View
                              </a>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <label className="flex items-center justify-center text-center gap-2 min-h-[48px] px-4 py-3 border-2 border-dashed border-slate-300 rounded-lg cursor-pointer hover:border-indigo-400 text-sm text-slate-600">
                    <Upload className="w-4 h-4" />
                    {existingIds.length > 0 ? 'Upload a replacement / additional ID (optional)' : "Upload driver's license or ID"}
                    <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" className="hidden"
                      onChange={e => { const l = e.target.files; if (l) setIdFiles(prev => [...prev, ...Array.from(l)].slice(0, 5)); e.target.value = ''; }} />
                  </label>
                  {idFiles.length > 0 && (
                    <ul className="mt-2 space-y-1.5">
                      {idFiles.map((file, i) => (
                        <li key={`${file.name}-${i}`} className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 text-sm">
                          <FileText className="w-4 h-4 text-indigo-500 shrink-0" />
                          <span className="flex-1 min-w-0 truncate">{file.name}</span>
                          <button type="button" onClick={() => setIdFiles(prev => prev.filter((_, j) => j !== i))} className="w-11 h-11 -my-2 -mr-2 flex items-center justify-center shrink-0 text-slate-400 hover:text-rose-600" aria-label="Remove file"><X className="w-4 h-4" /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-800 mb-3">Employment & income</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Row label="Employer"><input className={inputCls} value={d.currentEmployer} onChange={e => set('currentEmployer', e.target.value)} /></Row>
                    <Row label="Job title" hint="optional"><input className={inputCls} value={d.jobTitle} onChange={e => set('jobTitle', e.target.value)} /></Row>
                    <Row label="Monthly income ($)"><input className={inputCls} value={d.monthlyIncome} onChange={e => set('monthlyIncome', e.target.value)} /></Row>
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-800 mb-3">Emergency contact</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Row label="Name"><input className={inputCls} value={d.emergencyContactName} onChange={e => set('emergencyContactName', e.target.value)} /></Row>
                    <Row label="Relationship"><input className={inputCls} value={d.emergencyContactRelationship} onChange={e => set('emergencyContactRelationship', e.target.value)} /></Row>
                    <Row label="Phone"><input type="tel" className={inputCls} value={d.emergencyContactPhone} onChange={e => set('emergencyContactPhone', e.target.value)} /></Row>
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-800 mb-3">Household</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Row label="Other people living with you (name & age)" full><input className={inputCls} value={d.otherOccupants} onChange={e => set('otherOccupants', e.target.value)} /></Row>
                    <Row label="Pets">
                      <label className="flex items-center gap-2 min-h-[44px] text-sm text-slate-700 py-2.5">
                        <input type="checkbox" className="w-4 h-4 accent-indigo-600" checked={d.hasPets} onChange={e => set('hasPets', e.target.checked)} /> I have pets
                      </label>
                    </Row>
                    {d.hasPets ? (
                      <Row label="How many / which pets"><input className={inputCls} value={d.petsWhich} onChange={e => set('petsWhich', e.target.value)} /></Row>
                    ) : <div className="hidden sm:block" />}
                    <Row label="Vehicles (make, model, plate)" hint="optional" full>
                      <input className={inputCls} value={d.vehicles} onChange={e => set('vehicles', e.target.value)} />
                    </Row>
                    <Row label="Anything else we should know?" full><textarea rows={3} className={inputCls} value={d.additionalNotes} onChange={e => set('additionalNotes', e.target.value)} /></Row>
                  </div>
                </div>
              </div>

              <button onClick={submit} disabled={saving}
                className="mt-8 w-full min-h-[48px] py-3 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 disabled:opacity-50 flex items-center justify-center gap-2">
                {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</> : 'Save my details'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default CompleteProfilePage;
