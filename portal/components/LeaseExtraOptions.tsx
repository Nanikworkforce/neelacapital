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

const Tick: React.FC<{ label: string; checked: boolean; onChange: (v: boolean) => void }> = ({ label, checked, onChange }) => (
  <label className="flex items-center gap-2 text-sm cursor-pointer min-h-[40px]">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

const LeaseExtraOptions: React.FC<Props> = ({ leaseOptions: o, setLeaseOptions, rentAmount, depositAmount }) => {
  const set = (patch: Partial<LeaseOptions>) => setLeaseOptions({ ...o, ...patch });
  const setUtil = (patch: Partial<LeaseOptions['utilitiesIncluded']>) =>
    set({ utilitiesIncluded: { ...o.utilitiesIncluded, ...patch } });
  const setDue = (patch: Partial<LeaseOptions['amountsDue']>) =>
    set({ amountsDue: { ...o.amountsDue, ...patch } });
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
        <Text
          label="First payment due at move-in ($)"
          value={o.amountsDue.firstMonth}
          onChange={(v) => setDue({ firstMonth: v })}
          placeholder={fmt(rentAmount)}
        />
        <div className="sm:col-span-2">
          <label className={labelCls}>Special terms note (shown on the lease)</label>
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

      <Section title="Unit details">
        <div>
          <label className={labelCls}>Furnishing level</label>
          <select className={inputCls} value={o.furnishingLevel}
            onChange={(e) => set({ furnishingLevel: e.target.value as LeaseOptions['furnishingLevel'] })}>
            <option value="">Use property default</option>
            <option value="none">Unfurnished</option>
            <option value="semi">Semi-furnished</option>
            <option value="full">Fully furnished</option>
          </select>
        </div>
        <Text label="Occupant phone" value={o.occupantPhone} onChange={(v) => set({ occupantPhone: v })} placeholder="From application" />
        <Text label="Bedrooms" value={o.bedrooms} onChange={(v) => set({ bedrooms: v })} placeholder="From property" />
        <Text label="Bathrooms" value={o.bathrooms} onChange={(v) => set({ bathrooms: v })} placeholder="From property" />
      </Section>

      <Section title="Rent & fees">
        <Text label="Rent due day" value={o.rentDueDay} onChange={(v) => set({ rentDueDay: v })} placeholder="e.g. 3rd" />
        <Text label="Late fee amount ($)" value={o.lateFeeAmount} onChange={(v) => set({ lateFeeAmount: v })} placeholder="55.00" />
        <YesNo label="Late fee charged" value={o.lateFeeDaily} onChange={(v) => set({ lateFeeDaily: !!v })}
          yes="Daily until paid" no="One time" />
        <YesNo label="Returned check (NSF) fee" value={o.nsfUseMaxStatutory} onChange={(v) => set({ nsfUseMaxStatutory: !!v })}
          yes="Maximum allowed by law" no="Fixed amount" />
        {!o.nsfUseMaxStatutory && (
          <Text label="NSF fee ($)" value={o.nsfAmount} onChange={(v) => set({ nsfAmount: v })} placeholder="55.00" />
        )}
        <YesNo label="Prepaid rent required?" value={o.prepaidRentRequired} onChange={(v) => set({ prepaidRentRequired: !!v })} />
        {o.prepaidRentRequired && (
          <>
            <Text label="Prepaid rent amount ($)" value={o.prepaidRentAmount} onChange={(v) => set({ prepaidRentAmount: v })} />
            <Text label="Prepaid rent period" value={o.prepaidRentPeriod} onChange={(v) => set({ prepaidRentPeriod: v })} placeholder="e.g. last month" />
          </>
        )}
      </Section>

      <Section title="Other amounts due at move-in">
        <Text label="Prepaid rent ($)" value={o.amountsDue.prepaid} onChange={(v) => setDue({ prepaid: v })} placeholder="0.00" />
        <Text label="Pet fee ($)" value={o.amountsDue.petFee} onChange={(v) => setDue({ petFee: v })} placeholder="0.00" />
        <Text label="Other charge (label)" value={o.amountsDue.otherLabel} onChange={(v) => setDue({ otherLabel: v })} placeholder="None" />
        <Text label="Other charge ($)" value={o.amountsDue.otherAmount} onChange={(v) => setDue({ otherAmount: v })} placeholder="0.00" />
      </Section>

      <Section title="Utilities included">
        <div className="sm:col-span-2 flex flex-wrap gap-x-4 gap-y-1">
          <Tick label="Water" checked={o.utilitiesIncluded.water} onChange={(v) => setUtil({ water: v })} />
          <Tick label="Electricity" checked={o.utilitiesIncluded.electricity} onChange={(v) => setUtil({ electricity: v })} />
          <Tick label="Gas" checked={o.utilitiesIncluded.gas} onChange={(v) => setUtil({ gas: v })} />
          <Tick label="Internet / Wi-Fi" checked={o.utilitiesIncluded.internet} onChange={(v) => setUtil({ internet: v })} />
        </div>
        <Text label="Other utilities" value={o.utilitiesIncluded.other} onChange={(v) => setUtil({ other: v })} placeholder="e.g. Trash" wide />
      </Section>

      <Section title="Pets & smoking">
        <YesNo label="Pets allowed?" value={o.petsAllowed} onChange={(v) => set({ petsAllowed: v })} allowDefault="From application" />
        {o.petsAllowed && (
          <>
            <Text label="Pet fee ($)" value={o.petFee} onChange={(v) => set({ petFee: v })} />
            <Text label="Pet terms" value={o.petTerms} onChange={(v) => set({ petTerms: v })} placeholder="e.g. 1 cat" />
          </>
        )}
        <YesNo label="Smoking allowed?" value={o.smokingAllowed} onChange={(v) => set({ smokingAllowed: !!v })} />
        {o.smokingAllowed && (
          <Text label="Smoking areas" value={o.smokingAreas} onChange={(v) => set({ smokingAreas: v })} placeholder="e.g. Outside only" />
        )}
      </Section>

      <Section title="Payment methods">
        <div className="sm:col-span-2 flex flex-wrap gap-x-4 gap-y-1">
          <Tick label="Zelle" checked={o.payZelle} onChange={(v) => set({ payZelle: v })} />
          <Tick label="ACH" checked={o.payAch} onChange={(v) => set({ payAch: v })} />
          <Tick label="Cash" checked={o.payCash} onChange={(v) => set({ payCash: v })} />
          <Tick label="Check" checked={o.payCheck} onChange={(v) => set({ payCheck: v })} />
          <Tick label="Other" checked={o.payOther} onChange={(v) => set({ payOther: v })} />
        </div>
        {o.payOther && (
          <Text label="Other payment method" value={o.paymentOther} onChange={(v) => set({ paymentOther: v })} wide />
        )}
      </Section>

      <Section title="Co-signer">
        <YesNo label="Has a co-signer?" value={o.hasCosigner} onChange={(v) => set({ hasCosigner: !!v })} />
        {o.hasCosigner && (
          <>
            <Text label="Co-signer name" value={o.cosignerName} onChange={(v) => set({ cosignerName: v })} />
            <Text label="Co-signer phone" value={o.cosignerPhone} onChange={(v) => set({ cosignerPhone: v })} />
            <Text label="Co-signer address" value={o.cosignerAddress} onChange={(v) => set({ cosignerAddress: v })} wide />
          </>
        )}
      </Section>

      <Section title="Notices & rules">
        <Text label="Notice to end lease (days)" value={o.noticeDays} onChange={(v) => set({ noticeDays: v })} />
        <Text label="Landlord entry notice (hours)" value={o.entryNoticeHours} onChange={(v) => set({ entryNoticeHours: v })} />
        <Text label="Guest stay limit (hours)" value={o.guestHours} onChange={(v) => set({ guestHours: v })} />
        <Text label="Occupancy acceptance (hours)" value={o.occupancyAcceptHours} onChange={(v) => set({ occupancyAcceptHours: v })} />
        <Text label="Tenant days to fix a breach" value={o.defaultCureDays} onChange={(v) => set({ defaultCureDays: v })} />
        <Text label="Landlord days to fix a breach" value={o.landlordDefaultDays} onChange={(v) => set({ landlordDefaultDays: v })} />
      </Section>

      <Section title="Move-in inspection">
        <YesNo label="Inspection required?" value={o.moveInInspectionRequired} onChange={(v) => set({ moveInInspectionRequired: !!v })} />
        {o.moveInInspectionRequired && (
          <Text label="Inspection by (date)" type="date" value={o.moveInInspectionBy} onChange={(v) => set({ moveInInspectionBy: v })} />
        )}
      </Section>

      {o.leadPaintPre1978 && (
        <Section title="Lead paint details">
          <YesNo label="Known lead hazards?" value={o.leadKnownHazards} onChange={(v) => set({ leadKnownHazards: !!v })} />
          <YesNo label="Has lead reports?" value={o.leadHasReports} onChange={(v) => set({ leadHasReports: !!v })} />
          {o.leadKnownHazards && (
            <Text label="Explain hazards" value={o.leadExplain} onChange={(v) => set({ leadExplain: v })} wide />
          )}
          {o.leadHasReports && (
            <Text label="List reports" value={o.leadReportsList} onChange={(v) => set({ leadReportsList: v })} wide />
          )}
        </Section>
      )}
    </>
  );
};

export default LeaseExtraOptions;
