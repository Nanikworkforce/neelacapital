/** Questions the NCI lease asks that the application form did not: answers, checks and staff view. */
export type YesNoAnswer = boolean | null;
export type VehicleAnswer = { make: string; model: string; year: string; color: string; plate: string; state: string };

export type LeaseAnswers = {
  formerName: string;
  driverLicense: string;
  driverLicenseState: string;
  currentLivingSince: string;
  currentRent: string;
  currentLandlordName: string;
  currentLandlordPhone: string;
  reasonForLeaving: string;
  jobTitle: string;
  employmentStart: string;
  supervisorName: string;
  supervisorPhone: string;
  employerAddress: string;
  otherIncome: string;
  vehicles: VehicleAnswer[];
  petsVaccinated: YesNoAnswer;
  petBiteHistory: YesNoAnswer;
  petBiteDetails: string;
  everEvicted: YesNoAnswer;
  everBankrupt: YesNoAnswer;
  everConvicted: YesNoAnswer;
  explanation: string;
  smokes: YesNoAnswer;
  willInsure: YesNoAnswer;
  activeMilitary: YesNoAnswer;
};

export const EMPTY_VEHICLE: VehicleAnswer = { make: '', model: '', year: '', color: '', plate: '', state: '' };

export const EMPTY_LEASE_ANSWERS: LeaseAnswers = {
  formerName: '', driverLicense: '', driverLicenseState: '',
  currentLivingSince: '', currentRent: '', currentLandlordName: '', currentLandlordPhone: '', reasonForLeaving: '',
  jobTitle: '', employmentStart: '', supervisorName: '', supervisorPhone: '', employerAddress: '', otherIncome: '',
  vehicles: [],
  petsVaccinated: null, petBiteHistory: null, petBiteDetails: '',
  everEvicted: null, everBankrupt: null, everConvicted: null, explanation: '',
  smokes: null, willInsure: null, activeMilitary: null,
};

/** Same wording as section 7 of the lease. */
export const BACKGROUND_QUESTIONS = [
  ['everEvicted', 'Have you ever been evicted, asked to move out, or broken a rental agreement?'],
  ['everBankrupt', 'Have you ever declared bankruptcy?'],
  ['everConvicted', 'Within the past 7 years, have you been convicted of or pled guilty/no contest to a felony or misdemeanor involving violence, property damage, drugs, or theft?'],
  ['smokes', 'Do you smoke or use e-cigarettes / vaping products?'],
  ['willInsure', "Do you agree to maintain renter's insurance during the entire tenancy?"],
  ['activeMilitary', 'Are you currently serving on active military duty?'],
] as const;

/** First thing still missing, or null. */
export function leaseAnswersError(a: LeaseAnswers, hasPets: boolean): string | null {
  if (hasPets && a.petsVaccinated === null) return 'Please tell us if your pets have current vaccinations';
  if (hasPets && a.petBiteHistory === null) return 'Please tell us if any pet has a bite or aggression history';
  if (hasPets && a.petBiteHistory && !a.petBiteDetails.trim()) return 'Please give details of the pet bite or aggression history';
  const open = BACKGROUND_QUESTIONS.find(([key]) => a[key] === null);
  if (open) return `Please answer: ${open[1]}`;
  if ((a.everEvicted || a.everConvicted) && !a.explanation.trim()) {
    return 'Please explain your answer about past evictions, broken rental agreements or convictions';
  }
  return null;
}

/** What gets saved with the application. */
export function leaseAnswersPayload(a: LeaseAnswers, hasPets: boolean) {
  const t = (s: string) => s.trim();
  return {
    formerName: t(a.formerName),
    driverLicense: t(a.driverLicense),
    driverLicenseState: t(a.driverLicenseState),
    currentLivingSince: t(a.currentLivingSince),
    currentRent: t(a.currentRent),
    currentLandlordName: t(a.currentLandlordName),
    currentLandlordPhone: t(a.currentLandlordPhone),
    reasonForLeaving: t(a.reasonForLeaving),
    employment: {
      jobTitle: t(a.jobTitle),
      startDate: a.employmentStart,
      supervisorName: t(a.supervisorName),
      supervisorPhone: t(a.supervisorPhone),
      address: t(a.employerAddress),
    },
    otherIncome: t(a.otherIncome),
    vehicles: a.vehicles.filter((v) => Object.values(v).some((x) => x.trim())),
    petsVaccinated: hasPets ? a.petsVaccinated : null,
    petBiteHistory: hasPets ? a.petBiteHistory : null,
    petBiteDetails: hasPets && a.petBiteHistory ? t(a.petBiteDetails) : '',
    everEvicted: a.everEvicted,
    everBankrupt: a.everBankrupt,
    everConvicted: a.everConvicted,
    evictionFelonyExplanation: a.everEvicted || a.everConvicted ? t(a.explanation) : '',
    smokes: a.smokes,
    willInsure: a.willInsure,
    activeMilitary: a.activeMilitary,
  };
}

/** Answered questions as label/value rows for staff. */
export function leaseAnswerRows(app: unknown): [string, string][] {
  const d = (app && typeof app === 'object' ? app : {}) as Record<string, any>;
  const job = (d.employment && typeof d.employment === 'object' ? d.employment : {}) as Record<string, any>;
  const yn = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : '');
  const cars = Array.isArray(d.vehicles)
    ? d.vehicles.map((v: any) => [v?.year, v?.make, v?.model, v?.color, v?.plate && `plate ${v.plate} ${v.state || ''}`.trim()].filter(Boolean).join(' ')).join('; ')
    : d.vehicles;
  const rows: [string, unknown][] = [
    ['Former / maiden name', d.formerName],
    ["Driver's license", [d.driverLicense, d.driverLicenseState].filter(Boolean).join(' ')],
    ['At current address since', d.currentLivingSince],
    ['Current rent / mortgage', d.currentRent],
    ['Current landlord', [d.currentLandlordName, d.currentLandlordPhone].filter(Boolean).join(', ')],
    ['Reason for moving', d.reasonForLeaving],
    ['Job started', job.startDate],
    ['Supervisor', [job.supervisorName, job.supervisorPhone].filter(Boolean).join(', ')],
    ['Employer address', job.address],
    ['Other monthly income / source', d.otherIncome],
    ['Vehicles', cars],
    ['Pet vaccinations current', yn(d.petsVaccinated)],
    ['Pet bite or aggression history', [yn(d.petBiteHistory), d.petBiteDetails].filter(Boolean).join(' — ')],
    ['Evicted, asked to move out, or broken a rental agreement', yn(d.everEvicted)],
    ['Declared bankruptcy', yn(d.everBankrupt)],
    ['Conviction in the past 7 years (violence, property damage, drugs, theft)', yn(d.everConvicted)],
    ['Smokes or vapes', yn(d.smokes)],
    ["Agrees to keep renter's insurance", yn(d.willInsure)],
    ['Active military duty', yn(d.activeMilitary)],
  ];
  return rows.map(([k, v]) => [k, String(v ?? '').trim()] as [string, string]).filter(([, v]) => v);
}
