import React from 'react';
import { LeaseOptions } from '../utils/leaseOptions';

interface Props {
  leaseOptions: LeaseOptions;
  setLeaseOptions: (opts: LeaseOptions) => void;
  rentAmount?: number;
  depositAmount?: number;
}

const inputCls = 'w-full min-w-0 min-h-[44px] sm:min-h-[38px] p-2 border border-slate-300 rounded-lg text-sm';
const labelCls = 'block text-xs font-medium text-slate-600 mb-1';

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="sm:col-span-2 pt-3 border-t border-slate-200">
    <h5 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">{title}</h5>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">{children}</div>
  </div>
);

const Text: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  wide?: boolean;
}> = ({ label, value, onChange, placeholder, type = 'text', wide }) => (
  <div className={wide ? 'sm:col-span-2 min-w-0' : 'min-w-0'}>
    <label className={labelCls}>{label}</label>
    <input type={type} className={inputCls} value={value} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)} />
  </div>
);

const YesNo: React.FC<{
  label: string;
  value: boolean | null;
  onChange: (v: boolean | null) => void;
  yes?: string;
  no?: string;
  allowDefault?: string;
}> = ({ label, value, onChange, yes = 'Yes', no = 'No', allowDefault }) => (
  <div className="min-w-0">
    <label className={labelCls}>{label}</label>
    <select className={inputCls}
      value={value === null ? '' : value ? 'yes' : 'no'}
      onChange={(e) => onChange(e.target.value === '' ? null : e.target.value === 'yes')}>
      {allowDefault && <option value="">{allowDefault}</option>}
      <option value="no">{no}</option>
      <option value="yes">{yes}</option>
    </select>
  </div>
);

const LeaseExtraOptions: React.FC<Props> = ({ leaseOptions: o, setLeaseOptions, rentAmount, depositAmount }) => {
  const set = (patch: Partial<LeaseOptions>) => setLeaseOptions({ ...o, ...patch });
  const fmt = (n?: number) => (n != null ? n.toFixed(2) : '');

  return (
    <>
      <Section title="This tenant's money terms (does not change the listing)">
        <Text
          label="Monthly rent ($)"
          value={o.monthlyRent}
          onChange={(v) => set({ monthlyRent: v })}
          placeholder={fmt(rentAmount)}
        />
        <YesNo
          label="Deposit required?"
          value={o.securityDepositRequired}
          onChange={(v) => set({
            securityDepositRequired: !!v,
            securityDepositAmount: v ? o.securityDepositAmount : '0',
            amountsDue: { ...o.amountsDue, deposit: v ? o.amountsDue.deposit : '0' },
          })}
        />
        {o.securityDepositRequired && (
          <Text
            label="Deposit ($)"
            value={o.securityDepositAmount}
            onChange={(v) => set({
              securityDepositAmount: v,
              amountsDue: { ...o.amountsDue, deposit: v },
            })}
            placeholder={fmt(depositAmount)}
          />
        )}
        <div className="sm:col-span-2">
          <label className={labelCls}>Special terms note (added to the lease as a signed addendum)</label>
          <textarea
            className={`${inputCls} min-h-[4.5rem]`}
            value={o.specialTermsNote}
            onChange={(e) => set({ specialTermsNote: e.target.value })}
            placeholder="e.g. $750 due 15 Dec is prorated rent for 15–31 Dec only, not a refundable deposit. Full rent $1,500 begins 1 Jan."
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Use this for verbal deals: custom rent, mid-month move-in, or no deposit. Save before generating the lease.
          </p>
        </div>
      </Section>

      <Section title="Home">
        <Text label="ZIP code of the home" value={o.propertyZip} onChange={(v) => set({ propertyZip: v })} placeholder="e.g. 77011" />
      </Section>

      <Section title="Fees on the lease">
        <Text label="Late fee ($)" value={o.lateFeeAmount} onChange={(v) => set({ lateFeeAmount: v })} placeholder="55.00" />
        <Text label="Late fee applies after this day of the month" value={o.lateFeeAfterDay}
          onChange={(v) => set({ lateFeeAfterDay: v })} placeholder="e.g. 3rd" />
        <Text label="Application fee per adult ($)" value={o.applicationFee} onChange={(v) => set({ applicationFee: v })}
          placeholder="Left blank if empty" />
        <p className="sm:col-span-2 text-[11px] text-slate-500">
          This lease says rent is due on the 1st. Once it is signed, rent bills and late fees follow it.
        </p>
      </Section>

      <Section title="Repairs approved before move-in">
        <Text label="Repair 1" value={o.repair1} onChange={(v) => set({ repair1: v })} placeholder="NONE" wide />
        <Text label="Repair 2" value={o.repair2} onChange={(v) => set({ repair2: v })} />
        <Text label="Repair 3" value={o.repair3} onChange={(v) => set({ repair3: v })} />
      </Section>

      <Section title="Pets">
        <YesNo label="Pets allowed?" value={o.petsAllowed} onChange={(v) => set({ petsAllowed: v })} allowDefault="Not decided" />
        {o.petsAllowed && (
          <>
            <Text label="Pet fee ($)" value={o.petFee} onChange={(v) => set({ petFee: v })} />
            <Text label="Approved pets" value={o.petTerms} onChange={(v) => set({ petTerms: v })} placeholder="e.g. 1 cat" />
          </>
        )}
      </Section>
    </>
  );
};

export default LeaseExtraOptions;
