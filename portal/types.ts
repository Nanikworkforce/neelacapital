
export enum TenantStatus {
  APPLICANT = 'Applicant',
  APPROVED = 'Approved',
  ACTIVE = 'Active',
  PAST = 'Past',
  MOVING_OUT = 'Moving Out',
  EVICTION_PENDING = 'Eviction Pending',
  DECLINED = 'Declined'
}

export interface ApplicationData {
  submissionDate: string;
  
  // Property Preferences
  propertyAddress?: string;
  bedroomsDesired?: number[];
  bathroomsDesired?: number[];
  
  // Personal Information
  firstName?: string;
  lastName?: string;
  dateOfBirth?: string;
  currentAddress?: string;
  
  // Occupants
  otherOccupants?: string;
  hasOtherAdults?: boolean;
  occupantPhone?: string;
  earlyMoveInRequested?: boolean;
  earlyMoveInDate?: string;
  leaseOptions?: Record<string, unknown>;
  documentReviews?: Record<string, { status?: string; note?: string }>;
  /** Soft flag: monthly income is under 3× rent (application still accepted). */
  incomeBelow3xRent?: boolean;
  incomeToRentRatio?: number;
  incomeRequiredFor3x?: number;
  additionalIncomeNote?: string;
  requestResubmitMessage?: string;
  resubmitAllowed?: boolean;
  resubmitRequestedAt?: string;
  resubmittedAt?: string;
  moveOut?: {
    status?: string;
    moveOutDate?: string;
    reason?: string;
    inspectionNotes?: string;
    depositNotes?: string;
  };
  renewalDecision?: {
    decision?: 'renew' | 'not_renew' | 'undecided' | string;
    notes?: string;
    recordedAt?: string;
    recordedBy?: string;
    recordedByRole?: string;
  };
  renewalOffer?: {
    status?: 'draft' | 'offered' | 'accepted' | 'declined' | 'signed' | string;
    lease_start?: string;
    lease_end?: string;
    rent_amount?: string | number;
    legal_document_id?: number;
    offeredAt?: string;
    offeredBy?: string;
    decidedAt?: string;
    signedAt?: string;
  };

  // Employment/Income
  currentEmployer?: string;
  monthlyIncome?: number;
  
  // Rental History
  hasRentedRecently?: boolean;
  previousLandlordInfo?: string;
  hasEvictionOrFelony?: boolean;
  evictionFelonyExplanation?: string;
  
  // Policies & Agreement
  agreesToPolicy?: boolean;
  agreesNoSmoking?: boolean;
  hasPets?: boolean;
  petCount?: string;
  petsWhich?: string;
  desiredMoveInDate?: string;
  /** Preferred lease length in months (regular rentals; rent still billed monthly). */
  desiredLeaseMonths?: number;
  emergencyContact?: string;
  additionalNotes?: string;
  certificationAgreed?: boolean;
  
  // Legacy fields
  employment?: {
    employer: string;
    jobTitle: string;
    monthlyIncome: number;
    duration: string;
  };
  references?: {
    name: string;
    relation: string;
    phone: string;
  }[];
  documents?: {
    name: string;
    url: string;
    type: 'ID' | 'Income' | 'Other';
  }[];
  internalNotes?: string;
  backgroundCheckId?: string;
  ssnLast4?: string;
  dob?: string;
  jobTitle?: string;
  employer?: string;
  income?: string;
  consentBackgroundCheck?: boolean;
}

export interface Tenant {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: TenantStatus;
  propertyUnit: string;
  leaseStart: string;
  leaseEnd: string;
  rentAmount: number;
  deposit: number;
  balance: number;
  /** Backend: deposit cleared (Deposit payment or combined move-in payment). */
  depositPaid?: boolean;
  /** Backend: deposit/move-in proof waiting on admin confirm. */
  depositPending?: boolean;
  creditScore?: number; // Simulated TransUnion score
  backgroundCheckStatus?: 'Pending' | 'Clear' | 'Flagged';
  archivedAt?: string | null;
  applicationData?: ApplicationData;
  leaseStatus?: 'Draft' | 'Sent' | 'AwaitingOccupant' | 'AwaitingLandlord' | 'Signed' | 'Voided';
  signedLeaseUrl?: string;
  photoIdFiles?: any[];
  incomeVerificationFiles?: any[];
  backgroundCheckFiles?: any[];
  property?: number | null;
  unit?: number | null;
}

export interface Payment {
  id: string;
  tenantId: string;
  tenantName?: string;
  tenantPropertyUnit?: string;
  /** Invoice / submitted amount */
  amount: number;
  /** Amount staff confirmed as received (may differ from amount) */
  confirmedAmount?: number | null;
  date: string;
  status: 'Paid' | 'Pending' | 'Overdue' | 'Failed' | string;
  /** Soft review label: submitted | under_review | confirmed | rejected */
  reviewLabel?: string;
  type: 'Rent' | 'Late Fee' | 'Deposit' | 'Application Fee';
  method:
    | 'Stripe (ACH)' | 'Credit Card' | 'Cash' | 'Zelle' | 'Venmo' | 'CashApp' | 'Apple Pay' | 'Check'
    | 'Money Order' | 'Invoice' | 'Adjustment' | 'Auto' | 'Card' | 'Bank transfer';
  reference?: string;
  proofOfPaymentFiles?: { filename: string; path: string; size?: number }[];
  /** True when proof was uploaded and is waiting for staff confirmation */
  hasProof?: boolean;
  confirmedByName?: string;
  confirmedAt?: string;
  varianceNotes?: string;
  rejectionReason?: string;
}

export interface Invoice {
  id: string;
  tenantId: string;
  date: string;
  dueDate: string;
  amount: number;
  period: string;
  status: 'Paid' | 'Pending' | 'Overdue';
  items?: { description: string; amount: number }[];
}

export interface PortalNotification {
  id: string;
  type: 'Rent' | 'Maintenance' | 'System' | 'Message';
  title: string;
  message: string;
  date: string;
  read: boolean;
  actionUrl?: string;
}

export enum MaintenanceStatus {
  OPEN = 'Open',
  UNDER_REVIEW = 'Under Review',
  ASSIGNED = 'Assigned',
  SCHEDULED = 'Scheduled',
  IN_PROGRESS = 'In Progress',
  AWAITING_PARTS = 'Awaiting Parts',
  COMPLETED = 'Completed',
  RESOLVED = 'Resolved',
  CLOSED = 'Closed'
}

export interface MaintenanceRequest {
  id: string;
  tenantId: string;
  category: 'Plumbing' | 'Electrical' | 'HVAC' | 'Appliance' | 'General';
  description: string;
  status: MaintenanceStatus;
  priority: 'Low' | 'Medium' | 'High' | 'Emergency';
  createdAt: string;
  images?: string[];
  imageCount?: number;
  updates?: { date: string; message: string; author: string }[];
  assignedTo?: string;
  completionAttachments?: { name: string; url: string }[];
  workOrderNumber?: string;
  scheduledFor?: string;
  estimatedCost?: number | null;
  actualCost?: number | null;
  vendorId?: string | null;
  vendorName?: string;
  scopeOfWork?: string;
}

export type TourStatus =
  | 'new'
  | 'reviewing'
  | 'awaiting_response'
  | 'confirmed'
  | 'rescheduled'
  | 'completed'
  | 'cancelled'
  | string;

export interface TourHistoryEntry {
  at: string;
  action: string;
  detail?: string;
  by?: string;
}

export interface Inquiry {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  message: string;
  source: 'website' | 'portal' | 'lease_signing' | 'zillow' | 'referral' | 'other' | string;
  propertyAddress: string;
  propertyId?: string | null;
  status: 'new' | 'read' | 'archived';
  stage?: string;
  leadCategory?: string;
  followUpAt?: string;
  nextAction?: string;
  assignedToId?: string | null;
  tourType?: 'in_person' | 'virtual' | string;
  tourStatus?: TourStatus;
  preferredTimes?: string[];
  confirmedStartsAt?: string;
  confirmedEndsAt?: string;
  calendarEventId?: string | null;
  cancelReason?: string;
  tourInternalNotes?: string;
  tourHistory?: TourHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export enum LegalNoticeType {
  NOTICE_TO_VACATE_3_DAY = '3-Day Notice to Vacate',
  LEASE_TERMINATION_30_DAY = '30-Day Lease Termination',
  EVICTION_FILING = 'Eviction Filing Packet',
  LATE_RENT_NOTICE = 'Notice of Late Rent',
  LEASE_VIOLATION = 'Lease Violation Notice'
}

export interface LegalDocument {
  id: string;
  tenantId: string;
  type: LegalNoticeType | 'Lease Agreement';
  generatedContent: string;
  createdAt: string;
  status: 'Draft' | 'Sent' | 'Delivered' | 'Filed' | 'Signed';
  deliveryMethod?: 'Email' | 'Certified Mail' | 'Hand Delivered' | 'Portal' | 'In-House';
  trackingNumber?: string;
  pdfUrl?: string;
  signedPdfUrl?: string;
  signedAt?: string;
}

export type LeaseFieldType = 'checkbox' | 'text' | 'signature';

export interface LeaseSigningField {
  id: string;
  type: LeaseFieldType;
  label: string;
  page: number;
  /**
   * Normalized coordinates (0-1) relative to the page.
   * These make the overlay fully responsive across devices.
   */
  x: number;
  y: number;
  width: number;
  height: number;
  required?: boolean;
}

export interface LeaseSigningMetadata {
  id: string;
  tenantId: string;
  type: string;
  status: string;
  pdfUrl: string;
  fields: LeaseSigningField[];
}

export interface LeaseTemplate {
  id: string;
  name: string;
  content: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NoticeTemplate {
  id: string;
  name: string;
  type: LegalNoticeType;
  content: string;
  lastUpdated: string;
}

export interface Listing {
  id: string;
  title: string;
  address: string;
  price: number;
  priceWithUtilities?: number;
  deposit?: number;
  beds: number;
  baths: number;
  sqft: number;
  image: string;
  description: string;
  amenities: string[];
  status?: 'vacant' | 'occupied' | 'coming_soon';
  furnishingType?: string;
  furnishingsBreakdown?: string[];
}

export type PropertyStatus = 'vacant' | 'occupied' | 'coming_soon';

export interface Property {
  id: string;
  name: string;
  address: string;
  bedrooms?: number;
  bathrooms?: number;
  square_footage?: number;
  city: string;
  state: string;
  units: number;
  price?: number;
  priceWithUtilities?: number | null;
  deposit?: number | null;
  standardDeposit?: number;
  image?: string;
  status?: PropertyStatus;
  furnishingType?: string;
  furnishingsBreakdown?: string[];
  area?: string;
  shortStayEnabled?: boolean;
  shortStayNightlyRate?: number;
  shortStayMaxGuests?: number;
  effectiveNightlyRate?: number;
  effectiveMaxGuests?: number;
  effectiveCleaningFee?: number;
  effectiveCheckInTime?: string;
  effectiveCheckOutTime?: string;
  shortStayCheckInTime?: string;
  shortStayCheckOutTime?: string;
  shortStayCleaningFee?: number;
  shortStayListingTitle?: string;
  shortStayListingDescription?: string;
  shortStayListingArea?: string;
  shortStayListingLocation?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface OperatingExpense {
  id: string;
  property?: string | null;
  propertyName?: string;
  unit?: string | null;
  unitLabel?: string;
  amount: number;
  category: 'utilities' | 'maintenance' | 'taxes' | 'insurance' | 'management' | 'cleaning' | 'hoa' | 'advertising' | 'legal' | 'supplies' | 'transportation' | 'bank_charges' | 'mortgage_interest' | 'mortgage_principal' | 'depreciation' | 'other';
  visibility?: 'operating' | 'admin_only';
  date: string;
  notes?: string;
  createdByName?: string;
  createdByIsManager?: boolean;
  createdAt?: string;
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  approvalNotes?: string;
  approvedAt?: string;
}

/** Shared admin ↔ PM monthly Income / OpEx line inputs for a property door. */
export interface PropertyMonthInputLine {
  key: string;
  label: string;
  amount: number;
  accent?: boolean;
}

export interface PropertyMonthComputed {
  totalEffectiveIncome: number;
  totalOpex: number;
  mortgageInterest: number;
  principalRepayment: number;
  noi: number;
  cashFlowBeforeTax: number;
  annualDepreciation: number;
  depreciation: number;
  netProfit: number;
  cashInvested: number;
  capRatePct: number | null;
  cashOnCashPct: number | null;
}

export interface PropertyMonthInput {
  id: string;
  property: string;
  propertyName?: string;
  unit?: string | null;
  unitLabel: string;
  year: number;
  month: number;
  incomeLines: PropertyMonthInputLine[];
  opexLines: PropertyMonthInputLine[];
  financingLines: PropertyMonthInputLine[];
  computed?: PropertyMonthComputed | null;
  updatedBy?: number | null;
  updatedByName?: string | null;
  updatedAt?: string;
  createdAt?: string;
}

export interface PropertyManagerProfile {
  id: string;
  user: number;
  userEmail: string;
  userName: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  phone: string;
  status: 'pending' | 'approved' | 'declined';
  propertyIds: string[];
  assignedProperties: {
    id: string;
    name: string;
    address: string;
    city: string;
    state: string;
    image?: string | null;
  }[];
  createdAt: string;
  reviewedAt?: string | null;
}

export interface CreatePropertyManagerInput {
  email: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  password: string;
  phone?: string;
  propertyIds?: string[];
}

export interface PropertyManagerSignupInput {
  email: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  password: string;
  phone: string;
}

export interface PropertyFinancials {
  purchasePrice: number;
  downPayment: number;
  closingCost: number;
  loanAmount: number;
  interestRate: number;
  loanTermYears?: number | null;
  monthlyMortgagePayment: number;
  landValue: number;
  annualDepreciationYears: number;
  escrowNotes?: string;
}

export interface IncomeStatementUnitRow {
  unitId: string;
  propertyId: string;
  label: string;
  monthlyRent: number;
  status: string;
  rentIncome: number;
  totalExpenses: number;
  netIncome: number;
}

export interface IncomeStatementMonthlyRow {
  month: number;
  income: number;
  expenses: number;
  net: number;
}

export interface IncomeStatementRow {
  propertyId: string;
  propertyName: string;
  address?: string;
  city?: string;
  state?: string;
  unitsCount?: number;
  imageUrl?: string | null;
  rentIncome: number;
  shortStayIncome: number;
  totalIncome: number;
  totalExpenses: number;
  netIncome: number;
  units?: IncomeStatementUnitRow[];
  financials?: PropertyFinancials | null;
  monthly?: IncomeStatementMonthlyRow[];
}

export interface IncomeStatementSummary {
  year: number;
  isAdminView?: boolean;
  portfolio: {
    rentIncome: number;
    shortStayIncome: number;
    totalIncome: number;
    totalExpenses: number;
    netIncome: number;
  };
  byProperty: IncomeStatementRow[];
  byUnit?: IncomeStatementUnitRow[];
  expensesByCategory: Record<string, number>;
  monthly: { month: number; income: number; expenses: number; net: number }[];
}

export interface PropertyUnit {
  id: string;
  property: string;
  propertyName?: string;
  label: string;
  monthlyRent: number;
  status: 'occupied' | 'vacant' | 'coming_soon';
  sortOrder?: number;
  bedrooms?: number | null;
  bathrooms?: number | null;
  squareFootage?: number | null;
  notes?: string;
}

export type ShortStayBookingStatus =
  | 'pending_payment'
  | 'proof_submitted'
  | 'confirmed'
  | 'checked_in'
  | 'checked_out'
  | 'cancelled';

export interface ShortStayBooking {
  id: string;
  property: string;
  propertyName?: string;
  propertyAddress?: string;
  guestProfileId?: number | null;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  checkIn: string;
  checkOut: string;
  numGuests: number;
  nights: number;
  nightlyRate: number;
  discountPercent: number;
  cleaningFee?: number;
  totalAmount: number;
  paymentMethod: string;
  status: ShortStayBookingStatus;
  bookingSource?: string;
  specialRequests?: string;
  proofOfPaymentFiles?: { filename: string; path: string; size?: number; url?: string }[];
  guestIdFiles?: { filename: string; path: string; size?: number; url?: string }[];
  notes?: string;
  accessPin?: string;
  pinActive?: boolean;
  pinValid?: boolean;
  pinDeliveredAt?: string;
  pinRevokedAt?: string;
  checkedInAt?: string;
  checkedOutAt?: string;
  hasCleaningTask?: boolean;
  hasFeedback?: boolean;
  createdAt?: string;
}

export interface ShortStayBlockedDate {
  id: string;
  property: string;
  propertyName?: string;
  startDate: string;
  endDate: string;
  reason?: string;
  blockType?: 'blocked' | 'cleaning' | 'maintenance' | string;
  createdAt?: string;
}

export interface ShortStayGuest {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  notes?: string;
  stayCount: number;
  updatedAt?: string;
}

export interface ShortStayGuestMessage {
  id: string;
  booking: string;
  direction: 'staff' | 'guest' | 'system';
  subject?: string;
  body: string;
  createdByEmail?: string;
  createdAt?: string;
}

export interface ShortStayCleaningTask {
  id: string;
  booking: string;
  property: string;
  propertyName?: string;
  guestName?: string;
  bookingStatus?: string;
  checkoutDate: string;
  status: 'pending' | 'assigned' | 'in_progress' | 'completed' | 'verified' | string;
  assignedTo?: string;
  checklist?: Record<string, boolean>;
  linenNotes?: string;
  damageNotes?: string;
  notes?: string;
  completedAt?: string;
  verifiedAt?: string;
}

export interface ShortStayGuestFeedback {
  id: string;
  booking: string;
  guestName?: string;
  propertyName?: string;
  cleanlinessRating: number;
  conditionRating: number;
  communicationRating: number;
  overallRating: number;
  comments?: string;
  createdAt?: string;
}

export interface ShortStayPricingRecommendation {
  baseNightlyRate: number;
  suggestedNightlyRate: number;
  upliftPercent: number;
  nights: number;
  reasons: string[];
  baseTotal: number;
  suggestedTotal: number;
  staffControlsFinalPrice: boolean;
}

export interface ApplicationForm {
  // Property Preferences
  propertyAddress: string;
  bedroomsDesired: number[];
  bathroomsDesired: number[];
  withUtilities?: boolean;

  // Personal Information
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  currentAddressStreet: string;
  currentAddressCity: string;
  currentAddressState: string;
  currentAddressZip: string;
  
  // Occupants
  otherOccupantsList: { name: string; age: string; email?: string; relationship?: string; dob?: string }[];
  hasOtherAdults: boolean | null;
  occupantPhone: string;
  photoIdFiles: File[];
  
  // Employment/Income
  currentEmployer: string;
  monthlyIncome: string;
  incomeVerificationFiles: File[];
  
  // Rental History
  hasRentedRecently: boolean | null;
  previousAddress: string;
  landlordName: string;
  landlordContact: string;
  /** The rest of the questions on the NCI lease. */
  leaseAnswers: import('./utils/leaseAnswers').LeaseAnswers;
  
  // Policies & Agreement
  agreesNoSmoking: boolean;
  hasPets: boolean | null;
  petCount: string;
  petsWhich: string;
  desiredMoveInDate: string;
  /** Applicant request — admin/PM still confirms on lease options. */
  earlyMoveInRequested: boolean | null;
  earlyMoveInDate: string;
  /** Preferred stay length in months (1–24+). Does not change monthly rent billing. */
  desiredLeaseMonths: string;
  emergencyContactName: string;
  emergencyContactRelationship: string;
  emergencyContactPhone: string;
  additionalNotes: string;
  certificationAgreed: boolean;
  
  // Legacy fields (for backward compatibility)
  dob?: string;
  employer?: string;
  jobTitle?: string;
  income?: string;
  ssnLast4?: string;
  references?: { name: string; relation: string; phone: string }[];
  consentBackgroundCheck?: boolean;
}
