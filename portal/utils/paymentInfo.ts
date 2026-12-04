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
  methods_note: `Preferred payment method is Zelle to ${DEFAULT_ZELLE_EMAIL}.`,
});

