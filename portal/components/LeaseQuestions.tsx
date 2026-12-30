import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { BACKGROUND_QUESTIONS, EMPTY_VEHICLE, LeaseAnswers, VehicleAnswer, YesNoAnswer } from '../utils/leaseAnswers';

type Props = { answers: LeaseAnswers; set: (patch: Partial<LeaseAnswers>) => void };

const inputCls = 'w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500';

const Field: React.FC<{ label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string }> = ({
  label, value, onChange, placeholder, type = 'text',
}) => (
  <label className="block min-w-0">
    <span className="block text-sm font-medium text-slate-700 mb-1">{label}</span>
    <input type={type} className={inputCls} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
  </label>
);

const YesNo: React.FC<{ name: string; label: string; value: YesNoAnswer; onChange: (v: boolean) => void }> = ({
  name, label, value, onChange,
}) => (
  <fieldset>
    <legend className="block text-sm font-medium text-slate-700 mb-1">
      {label} <span className="text-rose-500">*</span>
    </legend>
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {([['Yes', true], ['No', false]] as const).map(([text, v]) => (
        <label key={text} className="flex items-center gap-2 min-h-[44px] cursor-pointer">
          <input
            type="radio"
            name={name}
            checked={value === v}
            onChange={() => onChange(v)}
            className="w-4 h-4 text-indigo-600 border-slate-300 focus:ring-indigo-500"
          />
          <span className="text-slate-700">{text}</span>
        </label>
      ))}
    </div>
  </fieldset>
);

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{children}</div>
);

export const IdentityQuestions: React.FC<Props> = ({ answers: a, set }) => (
  <Grid>
    <Field label="Former / maiden name (if any)" value={a.formerName} onChange={(v) => set({ formerName: v })} />
    <div className="grid grid-cols-[1fr_5rem] gap-3">
      <Field label="Driver's license number" value={a.driverLicense} onChange={(v) => set({ driverLicense: v })} />
      <Field label="State" value={a.driverLicenseState} onChange={(v) => set({ driverLicenseState: v })} placeholder="TX" />
    </div>
  </Grid>
);

export const CurrentHomeQuestions: React.FC<Props> = ({ answers: a, set }) => (
  <div className="space-y-4">
    <p className="text-sm font-medium text-slate-700">About where you live now</p>
    <Grid>
      <Field label="Living there since" value={a.currentLivingSince} onChange={(v) => set({ currentLivingSince: v })} placeholder="e.g., 03/2023" />
      <Field label="Monthly rent or mortgage ($)" value={a.currentRent} onChange={(v) => set({ currentRent: v })} placeholder="e.g., 1200" />
      <Field label="Current landlord or mortgage company" value={a.currentLandlordName} onChange={(v) => set({ currentLandlordName: v })} />
      <Field label="Their phone" type="tel" value={a.currentLandlordPhone} onChange={(v) => set({ currentLandlordPhone: v })} />
    </Grid>
    <Field label="Reason for moving" value={a.reasonForLeaving} onChange={(v) => set({ reasonForLeaving: v })} />
  </div>
);

export const JobQuestions: React.FC<Props> = ({ answers: a, set }) => (
  <Grid>
    <Field label="Position" value={a.jobTitle} onChange={(v) => set({ jobTitle: v })} />
    <Field label="Start date" type="date" value={a.employmentStart} onChange={(v) => set({ employmentStart: v })} />
    <Field label="Supervisor name" value={a.supervisorName} onChange={(v) => set({ supervisorName: v })} />
    <Field label="Supervisor phone" type="tel" value={a.supervisorPhone} onChange={(v) => set({ supervisorPhone: v })} />
    <Field label="Employer address" value={a.employerAddress} onChange={(v) => set({ employerAddress: v })} />
    <Field label="Other monthly income and source" value={a.otherIncome} onChange={(v) => set({ otherIncome: v })} placeholder="e.g., 400 child support" />
  </Grid>
);

export const PetQuestions: React.FC<Props> = ({ answers: a, set }) => (
  <div className="space-y-4">
    <YesNo name="petsVaccinated" label="Are their vaccinations current?" value={a.petsVaccinated} onChange={(v) => set({ petsVaccinated: v })} />
    <YesNo name="petBiteHistory" label="Any bite or aggression history?" value={a.petBiteHistory} onChange={(v) => set({ petBiteHistory: v })} />
    {a.petBiteHistory && (
      <Field label="Please give details" value={a.petBiteDetails} onChange={(v) => set({ petBiteDetails: v })} />
    )}
  </div>
);

export const VehicleQuestions: React.FC<Props> = ({ answers: a, set }) => {
  const change = (i: number, patch: Partial<VehicleAnswer>) =>
    set({ vehicles: a.vehicles.map((v, n) => (n === i ? { ...v, ...patch } : v)) });
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium text-slate-700">
        Vehicles <span className="text-slate-400 font-normal">(up to 2)</span>
      </p>
      {a.vehicles.map((v, i) => (
        <div key={i} className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Field label="Make" value={v.make} onChange={(x) => change(i, { make: x })} />
            <Field label="Model" value={v.model} onChange={(x) => change(i, { model: x })} />
            <Field label="Year" value={v.year} onChange={(x) => change(i, { year: x })} />
            <Field label="Color" value={v.color} onChange={(x) => change(i, { color: x })} />
            <Field label="License plate" value={v.plate} onChange={(x) => change(i, { plate: x })} />
            <Field label="Plate state" value={v.state} onChange={(x) => change(i, { state: x })} placeholder="TX" />
          </div>
          <button
            type="button"
            onClick={() => set({ vehicles: a.vehicles.filter((_, n) => n !== i) })}
            className="min-h-[44px] flex items-center gap-2 text-sm text-slate-500 hover:text-rose-600"
          >
            <Trash2 className="w-4 h-4" /> Remove vehicle {i + 1}
          </button>
        </div>
      ))}
      {a.vehicles.length < 2 && (
        <button
          type="button"
          onClick={() => set({ vehicles: [...a.vehicles, { ...EMPTY_VEHICLE }] })}
          className="flex items-center gap-2 px-4 py-2.5 text-indigo-600 hover:bg-indigo-50 border-2 border-dashed border-indigo-200 rounded-lg font-medium"
        >
          <Plus className="w-5 h-5" /> Add a vehicle
        </button>
      )}
    </div>
  );
};

export const BackgroundQuestions: React.FC<Props> = ({ answers: a, set }) => (
  <div className="space-y-4">
    {BACKGROUND_QUESTIONS.map(([key, label]) => (
      <YesNo key={key} name={key} label={label} value={a[key]} onChange={(v) => set({ [key]: v })} />
    ))}
    {(a.everEvicted || a.everConvicted) && (
      <label className="block">
        <span className="block text-sm font-medium text-slate-700 mb-1">
          Please explain the eviction, broken agreement or conviction <span className="text-rose-500">*</span>
        </span>
        <textarea className={inputCls} rows={3} value={a.explanation} onChange={(e) => set({ explanation: e.target.value })} />
      </label>
    )}
  </div>
);
