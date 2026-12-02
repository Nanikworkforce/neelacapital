/** Same Zelle destination printed on the Neela Texas Residential Lease (Preferable). */
export const DEFAULT_ZELLE_EMAIL = 'neelarealestatellc@gmail.com';
export const DEFAULT_ZELLE_NAME = 'Neela Real Estate LLC';
export const DEFAULT_OFFICE_ADDRESS = '6705 Sherman Street, Houston, Texas 77011';
export const DEFAULT_OFFICE_PHONE = '(832) 429-6309';

export type RentPaymentInfo = {
  primary_method: 'zelle';
  zelle: {
    email: string;
    name: string;
    label: string;
    preferable: boolean;
    memo_hint: string;
  };
  office: {
    address: string;
    phone: string;
    hours: string;
  };
  methods_note: string;
};

export const defaultRentPaymentInfo = (): RentPaymentInfo => ({
  primary_method: 'zelle',
  zelle: {
    email: DEFAULT_ZELLE_EMAIL,
    name: DEFAULT_ZELLE_NAME,
    label: `Zelle: ${DEFAULT_ZELLE_EMAIL}`,
    preferable: true,
    memo_hint: 'Rent - [Your Unit Number]',
  },
  office: {
    address: DEFAULT_OFFICE_ADDRESS,
    phone: DEFAULT_OFFICE_PHONE,
    hours: 'Monday–Friday, 9:00 AM – 5:00 PM',
  },
  methods_note: `Primary payment method is Zelle to ${DEFAULT_ZELLE_EMAIL} (same details as your lease).`,
});

let cached: RentPaymentInfo | null = null;

/** Load rent/Zelle instructions from site-settings (falls back to lease defaults). */
export async function loadRentPaymentInfo(apiOrigin: string): Promise<RentPaymentInfo> {
  if (cached) return cached;
  const fallback = defaultRentPaymentInfo();
  try {
    const res = await fetch(`${apiOrigin.replace(/\/+$/, '')}/api/site-settings/`);
    if (!res.ok) return fallback;
    const data = await res.json();
    const z = data?.payment?.zelle;
    if (!z?.email) return fallback;
    const office = data?.payment?.office || {};
    cached = {
      primary_method: 'zelle',
      zelle: {
        email: String(z.email),
        name: String(z.name || DEFAULT_ZELLE_NAME),
        label: String(z.label || `Zelle: ${z.email}`),
        preferable: z.preferable !== false,
        memo_hint: String(z.memo_hint || 'Rent - [Your Unit Number]'),
      },
      office: {
        address: String(office.address || DEFAULT_OFFICE_ADDRESS),
        phone: String(office.phone || DEFAULT_OFFICE_PHONE),
        hours: String(office.hours || fallback.office.hours),
      },
      methods_note: String(data.payment.methods_note || fallback.methods_note),
    };
    return cached;
  } catch {
    return fallback;
  }
}
