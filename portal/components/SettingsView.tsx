import React, { useState, useEffect, useMemo } from 'react';
import { 
  Building2, FileText, DollarSign, Palette, Save, Plus, Trash2, Upload,
  Check, AlertCircle, LayoutTemplate, Calendar, Home, Sliders, Mail, X, Loader2, UserCog, PenTool
} from 'lucide-react';
import LandlordSignaturePanel from './LandlordSignaturePanel';
import { api } from '../services/api';
import { Property, PropertyUnit } from '../types';
import Modal from './Modal';
import ViewportPortal from './ViewportPortal';
import PropertyManagersPanel from './PropertyManagersPanel';
import { assetUrl } from '../utils/basePath';
import {
  PORTFOLIO_DISPLAY_ORDER,
  getPropertyGroupKeyFromProperty,
  propertiesForPortfolioDisplay,
  sortPropertiesForPortfolioDisplay,
} from '../utils/propertyGrouping';

const PROPERTY_AREAS = PORTFOLIO_DISPLAY_ORDER;

const SettingsView: React.FC<{ mode?: 'admin' | 'manager' }> = ({ mode = 'admin' }) => {
  const [activeTab, setActiveTab] = useState<'properties' | 'managers' | 'templates' | 'finance' | 'branding' | 'signature'>('properties');

  // Properties - Real API Data
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  // Add Property Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addFormData, setAddFormData] = useState({
    name: '',
    address: '',
    city: '',
    state: '',
    area: '',
    units: 1,
    price: undefined as number | undefined,
    price_with_utilities: undefined as number | undefined,
    deposit: undefined as number | undefined,
    bedrooms: 2,
    bathrooms: 2,
    square_footage: 1000,
    status: 'vacant' as 'vacant' | 'occupied' | 'coming_soon',
    furnishing_type: '',
    furnishings_breakdown: '',
    image: '',
  });
  const [addImageFile, setAddImageFile] = useState<File | null>(null);
  const [addImagePreview, setAddImagePreview] = useState<string | null>(null);
  
  // Edit Modal State
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingProperty, setEditingProperty] = useState<Property | null>(null);
  const [editFormData, setEditFormData] = useState({
    name: '',
    address: '',
    city: '',
    state: '',
    area: '',
    units: 1,
    price: undefined as number | undefined,
    price_with_utilities: undefined as number | undefined,
    deposit: undefined as number | undefined,
    bedrooms: 2,
    bathrooms: 2,
    square_footage: 1000,
    status: 'vacant' as 'vacant' | 'occupied' | 'coming_soon',
    furnishing_type: '',
    furnishings_breakdown: '',
    image: '',
  });
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [editUnits, setEditUnits] = useState<PropertyUnit[]>([]);
  const [unitLabel, setUnitLabel] = useState('');
  const [unitRent, setUnitRent] = useState('');
  const [unitsBusy, setUnitsBusy] = useState(false);
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const PROPERTIES_PAGE_SIZE = 12;
  const [propertiesToShow, setPropertiesToShow] = useState(PROPERTIES_PAGE_SIZE);

  // Templates
  const [appConfig, setAppConfig] = useState({
    requireEmployment: true,
    requireReferences: true,
    requireSSN: false,
    applicationFee: 45,
    consentText: "I authorize Neela Capital Investment to perform background checks...",
  });
  const [leaseTemplate, setLeaseTemplate] = useState(`RESIDENTIAL LEASE AGREEMENT

This agreement is made on {{date}} between:
Landlord: {{company_name}}
Tenant: {{tenant_name}}

Property: {{property_address}}
Rent: $\{{rent_amount}} due on the {{due_day}} of each month.
Term: {{lease_term}} months beginning on {{start_date}}.

1. PAYMENT
Tenant agrees to pay rent by the due date. Late fees apply as follows: $\{{late_fee_initial}} initial + $\{{late_fee_daily}}/day.

2. MAINTENANCE
Tenant agrees to maintain the property in good condition.

Signatures:
________________________ Landlord
________________________ Tenant`);

  // Finance (persisted via /api/finance-settings/)
  const [finance, setFinance] = useState({
    dueDay: 1,
    gracePeriod: 3,
    lateFeeInitial: 50,
    lateFeeDaily: 10,
    remindDaysBefore: 3,
    autoRentCharges: true,
    autoReminders: true,
    autoLateFees: true,
    currency: 'USD',
  });
  const [financeLoading, setFinanceLoading] = useState(false);
  const [financeSaving, setFinanceSaving] = useState(false);
  const [financeRunning, setFinanceRunning] = useState(false);
  const [financeMessage, setFinanceMessage] = useState<string | null>(null);

  // Branding
  const [branding, setBranding] = useState({
    companyName: 'Neela Capital Investment',
    primaryColor: '#4f46e5',
    logoUrl: assetUrl('/images/logo.png'),
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setFinanceLoading(true);
        const data = await api.getFinanceSettings();
        if (cancelled) return;
        setFinance((prev) => ({
          ...prev,
          dueDay: data.due_day ?? prev.dueDay,
          gracePeriod: data.grace_period_days ?? prev.gracePeriod,
          lateFeeInitial: Number(data.late_fee_initial ?? prev.lateFeeInitial),
          lateFeeDaily: Number(data.late_fee_daily ?? prev.lateFeeDaily),
          remindDaysBefore: data.remind_days_before ?? prev.remindDaysBefore,
          autoRentCharges: data.auto_rent_charges ?? prev.autoRentCharges,
          autoReminders: data.auto_reminders ?? prev.autoReminders,
          autoLateFees: data.auto_late_fees ?? prev.autoLateFees,
        }));
      } catch {
        /* keep defaults if endpoint unavailable */
      } finally {
        if (!cancelled) setFinanceLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleSaveFinance = async () => {
    try {
      setFinanceSaving(true);
      setFinanceMessage(null);
      await api.saveFinanceSettings({
        dueDay: finance.dueDay,
        gracePeriod: finance.gracePeriod,
        lateFeeInitial: finance.lateFeeInitial,
        lateFeeDaily: finance.lateFeeDaily,
        remindDaysBefore: finance.remindDaysBefore,
        autoRentCharges: finance.autoRentCharges,
        autoReminders: finance.autoReminders,
        autoLateFees: finance.autoLateFees,
      });
      setFinanceMessage('Payment rules saved. Daily automation will use these values.');
    } catch (err) {
      setFinanceMessage(err instanceof Error ? err.message : 'Could not save payment rules');
    } finally {
      setFinanceSaving(false);
    }
  };

  const handleRunRentOps = async () => {
    try {
      setFinanceRunning(true);
      setFinanceMessage(null);
      const result = await api.runRentOpsNow();
      const c = result?.rent_ops?.charges?.created ?? 0;
      const r = result?.rent_ops?.reminders?.sent ?? 0;
      const f = (result?.rent_ops?.late_fees?.initial ?? 0) + (result?.rent_ops?.late_fees?.daily ?? 0);
      setFinanceMessage(`Ran now: ${c} rent charge(s), ${r} reminder(s), ${f} late fee(s).`);
    } catch (err) {
      setFinanceMessage(err instanceof Error ? err.message : 'Could not run rent ops');
    } finally {
      setFinanceRunning(false);
    }
  };

  // Fetch properties on mount
  useEffect(() => {
    const fetchProperties = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await api.getProperties();
        setProperties(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch properties');
      } finally {
        setLoading(false);
      }
    };
    fetchProperties();
  }, []);

  useEffect(() => {
    setPropertiesToShow(prev => {
      if (properties.length === 0) return prev;
      if (prev > properties.length) return properties.length;
      if (prev === 0) return Math.min(PROPERTIES_PAGE_SIZE, properties.length);
      return prev;
    });
  }, [properties.length]);

  const displayProperties = useMemo(
    () => sortPropertiesForPortfolioDisplay(propertiesForPortfolioDisplay(properties)),
    [properties]
  );

  const settingsByBuilding = useMemo(() => {
    const shown = displayProperties.slice(0, propertiesToShow);
    const map = new Map<string, typeof shown>();
    for (const p of shown) {
      const k = getPropertyGroupKeyFromProperty(p);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(p);
    }
    const keys = [
      ...PORTFOLIO_DISPLAY_ORDER.filter((k) => map.has(k)),
      ...[...map.keys()].filter((k) => !PORTFOLIO_DISPLAY_ORDER.includes(k)),
    ];
    return keys.map((groupKey) => ({ groupKey, items: map.get(groupKey)! }));
  }, [displayProperties, propertiesToShow]);

  const handleAddProperty = async () => {
    if (!addFormData.name.trim() || !addFormData.address.trim() || !addFormData.city.trim() || !addFormData.state.trim()) {
      setError('Please fill in all required fields');
      return;
    }
    try {
      setIsSaving(true);
      setError(null);
      const newProperty = await api.createProperty({
        name: addFormData.name,
        address: addFormData.address,
        city: addFormData.city,
        state: addFormData.state,
        area: addFormData.area.trim() || undefined,
        units: addFormData.units,
        price: addFormData.price,
        priceWithUtilities: addFormData.price_with_utilities ?? null,
        deposit: addFormData.deposit ?? addFormData.price ?? null,
        bedrooms: addFormData.bedrooms,
        bathrooms: addFormData.bathrooms,
        square_footage: addFormData.square_footage,
        status: addFormData.status,
        furnishingType: addFormData.furnishing_type || undefined,
        furnishingsBreakdown: addFormData.furnishings_breakdown
          ? addFormData.furnishings_breakdown.split(/[\n,]+/).map(s => s.trim()).filter(Boolean)
          : undefined,
        image: addFormData.image.trim() || undefined,
      }, addImageFile);
      setProperties([...properties, newProperty]);
      setIsAddModalOpen(false);
      setAddFormData({ name: '', address: '', city: '', state: '', area: '', units: 1, price: undefined, price_with_utilities: undefined, deposit: undefined, bedrooms: 2, bathrooms: 2, square_footage: 1000, status: 'vacant', furnishing_type: '', furnishings_breakdown: '', image: '' });
      setAddImageFile(null);
      setAddImagePreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create property');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddCancel = () => {
    setIsAddModalOpen(false);
    setAddFormData({ name: '', address: '', city: '', state: '', area: '', units: 1, price: undefined, price_with_utilities: undefined, deposit: undefined, bedrooms: 2, bathrooms: 2, square_footage: 1000, status: 'vacant', furnishing_type: '', furnishings_breakdown: '', image: '' });
    setAddImageFile(null);
    setAddImagePreview(null);
    setError(null);
  };

  const handleAddImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        setError('Please select a valid image file');
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        setError('Image size must be less than 5MB');
        return;
      }
      setAddImageFile(file);
      setError(null);
      const reader = new FileReader();
      reader.onloadend = () => {
        setAddImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
      setAddFormData({...addFormData, image: ''});
    }
  };

  const handleRemoveAddImage = () => {
    setAddImageFile(null);
    setAddImagePreview(null);
  };

  const handleDeleteProperty = async (id: string) => {
    setConfirmModal({
      isOpen: true,
      title: 'Delete Property',
      message: 'Are you sure you want to delete this property?',
      onConfirm: async () => {
        try {
          setIsSaving(true);
          setError(null);
          await api.deleteProperty(id);
          setProperties(properties.filter(p => p.id !== id));
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to delete property');
        } finally {
          setIsSaving(false);
        }
      },
    });
  };

  const handleEditClick = (property: Property) => {
    setEditingProperty(property);
    setEditFormData({
      name: property.name,
      address: property.address,
      city: property.city,
      state: property.state,
      area: property.area || '',
      units: property.units,
      price: property.price,
      price_with_utilities: property.priceWithUtilities ?? undefined,
      deposit: property.deposit ?? property.standardDeposit ?? property.price,
      bedrooms: property.bedrooms || 2,
      bathrooms: property.bathrooms || 2,
      square_footage: property.square_footage || 1000,
      status: property.status === 'occupied' || property.status === 'coming_soon' ? property.status : 'vacant',
      furnishing_type: property.furnishingType || '',
      furnishings_breakdown: property.furnishingsBreakdown?.join('\n') || '',
      image: property.image || '',
    });
    setImageFile(null);
    setImagePreview(null);
    setUnitLabel('');
    setUnitRent(property.price != null ? String(property.price) : '');
    
    // Logic: Always use upload mode, but show existing image as preview
    // Since we removed the URL option, we just set the preview if an image exists.
    if (property.image) {
        setImagePreview(property.image);
    }

    setIsEditModalOpen(true);
    setUnitsBusy(true);
    api.getPropertyUnits(property.id)
      .then(setEditUnits)
      .catch(() => setEditUnits([]))
      .finally(() => setUnitsBusy(false));
  };

  const handleEditSave = async () => {
    if (!editingProperty) return;
    if (!editFormData.name.trim() || !editFormData.address.trim() || !editFormData.city.trim() || !editFormData.state.trim()) {
      setError('Please fill in all required fields');
      return;
    }
    try {
      setIsSaving(true);
      setError(null);
      const updated = await api.updateProperty(editingProperty.id, {
        name: editFormData.name,
        address: editFormData.address,
        city: editFormData.city,
        state: editFormData.state,
        area: editFormData.area.trim() || undefined,
        units: editFormData.units,
        price: editFormData.price,
        priceWithUtilities: editFormData.price_with_utilities ?? null,
        deposit: editFormData.deposit ?? null,
        bedrooms: editFormData.bedrooms,
        bathrooms: editFormData.bathrooms,
        square_footage: editFormData.square_footage,
        status: editFormData.status,
        furnishingType: editFormData.furnishing_type || undefined,
        furnishingsBreakdown: editFormData.furnishings_breakdown
          ? editFormData.furnishings_breakdown.split(/[\n,]+/).map(s => s.trim()).filter(Boolean)
          : undefined,
        image: imageFile ? undefined : (editFormData.image.trim() || undefined),
      }, imageFile);
      setProperties(properties.map(p => p.id === editingProperty.id ? updated : p));
      setIsEditModalOpen(false);
      setEditingProperty(null);
      setImageFile(null);
      setImagePreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update property');
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditCancel = () => {
    setIsEditModalOpen(false);
    setEditingProperty(null);
    setEditFormData({ name: '', address: '', city: '', state: '', area: '', units: 1, price: undefined, price_with_utilities: undefined, deposit: undefined, bedrooms: 2, bathrooms: 2, square_footage: 1000, status: 'vacant', furnishing_type: '', furnishings_breakdown: '', image: '' });
    setImageFile(null);
    setImagePreview(null);
    setEditUnits([]);
    setUnitLabel('');
    setUnitRent('');
  };

  const refreshEditUnits = async (propertyId: string) => {
    setUnitsBusy(true);
    try {
      setEditUnits(await api.getPropertyUnits(propertyId));
    } catch {
      /* keep prior */
    } finally {
      setUnitsBusy(false);
    }
  };

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      // Validate file type
      if (!file.type.startsWith('image/')) {
        setError('Please select a valid image file');
        return;
      }
      // Validate file size (5MB max)
      if (file.size > 5 * 1024 * 1024) {
        setError('Image size must be less than 5MB');
        return;
      }
      setImageFile(file);
      setError(null);
      // Create preview
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
      // Clear URL input when file is selected
      setEditFormData({...editFormData, image: ''});
    }
  };

  const handleRemoveImage = () => {
    setImageFile(null);
    setImagePreview(null);
  };

  // --- SUB-COMPONENTS ---

  const TabButton = ({ id, label, icon: Icon }: any) => (
    <button
      onClick={() => setActiveTab(id)}
      className={`
        flex items-center shrink-0 whitespace-nowrap min-h-11 px-3.5 py-3 sm:px-6 sm:py-4 text-sm font-medium border-b-2 transition-colors
        ${activeTab === id 
          ? 'border-indigo-600 text-indigo-600 bg-indigo-50/50' 
          : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300 hover:bg-slate-50'}
      `}
    >
      <Icon className="w-4 h-4 mr-2" />
      {label}
    </button>
  );

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in pb-12 min-w-0">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-800 break-words">Setup & Configuration</h2>
          <p className="text-slate-500">Manage properties, templates, and system preferences.</p>
        </div>
        <button className="flex items-center justify-center self-start sm:self-auto min-h-11 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 shadow-sm shrink-0">
          <Save className="w-4 h-4 mr-2" /> Save Changes
        </button>
      </div>

      {/* Error Message */}
      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-rose-800 text-sm flex items-center justify-between gap-2">
          <span className="min-w-0 break-words">{error}</span>
          <button onClick={() => setError(null)} className="text-rose-600 hover:text-rose-800">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden min-h-[65vh] lg:min-h-[600px] flex flex-col">
        {/* Tabs */}
        <div className="flex border-b border-slate-200 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TabButton id="properties" label="Properties & Units" icon={Building2} />
          <TabButton id="managers" label="Property Managers" icon={UserCog} />
          <TabButton id="templates" label="Application & Lease" icon={FileText} />
          <TabButton id="finance" label="Payment Rules" icon={DollarSign} />
          <TabButton id="branding" label="Branding & Look" icon={Palette} />
          {mode === 'admin' && <TabButton id="signature" label="Landlord Signature" icon={PenTool} />}
        </div>

        <div className="p-3 sm:p-6 flex-1 bg-slate-50/50 min-w-0">
          
          {/* 1. PROPERTIES TAB */}
          {activeTab === 'properties' && (
            <div className="max-w-4xl space-y-6">
              <div className="bg-white p-4 sm:p-6 rounded-lg border border-slate-200 shadow-sm">
                <h3 className="text-lg font-semibold text-slate-800 mb-4">Property Portfolio</h3>
                {loading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
                  </div>
                ) : (
                  <>
                    <div className="space-y-3 mb-6">
                      {properties.length === 0 ? (
                        <div className="text-center py-8 text-slate-500">
                          <Home className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                          <p>No properties yet. Add your first property below.</p>
                        </div>
                      ) : (
                        <>
                        {settingsByBuilding.map(({ groupKey, items }) => (
                          <div key={groupKey} className="space-y-2">
                            <h4 className="text-sm font-bold text-slate-700 pt-2">{groupKey}</h4>
                            {items.map(prop => (
                          <div key={prop.id} className="flex flex-col min-[480px]:flex-row min-[480px]:items-center justify-between gap-3 p-3 sm:p-4 bg-slate-50 rounded-lg border border-slate-200 hover:border-indigo-200 transition-colors group">
                            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                              <div className="shrink-0 w-10 h-10 bg-white rounded-full flex items-center justify-center border border-slate-200 text-slate-400">
                                <Home className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h4 className="font-bold text-slate-800 break-words">{prop.name}</h4>
                                  {prop.status === 'occupied' && (
                                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">Occupied</span>
                                  )}
                                  {prop.status === 'coming_soon' && (
                                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">Coming Soon</span>
                                  )}
                                </div>
                                <p className="text-sm text-slate-500 break-words">{prop.address}, {prop.city}, {prop.state} • <span className="font-medium text-indigo-600">{prop.units} Units</span></p>
                                {(prop.furnishingType || (prop.furnishingsBreakdown && prop.furnishingsBreakdown.length > 0)) && (
                                  <p className="text-xs text-slate-600 mt-1">{prop.furnishingType || 'Furnished'}{prop.furnishingsBreakdown?.length ? ` (${prop.furnishingsBreakdown.slice(0, 3).join(', ')}${prop.furnishingsBreakdown.length > 3 ? '...' : ''})` : ''}</p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-2 shrink-0 transition-opacity [@media(hover:hover)_and_(min-width:1024px)]:opacity-0 [@media(hover:hover)_and_(min-width:1024px)]:group-hover:opacity-100 focus-within:opacity-100">
                              <button 
                                onClick={() => handleEditClick(prop)}
                                className="min-h-10 lg:min-h-0 px-3 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-50"
                              >
                                Edit
                              </button>
                              <button 
                                onClick={() => handleDeleteProperty(prop.id)} 
                                disabled={isSaving}
                                className="min-h-10 min-w-10 lg:min-h-0 lg:min-w-0 inline-flex items-center justify-center p-1.5 text-rose-400 hover:text-rose-600 hover:bg-rose-50 rounded disabled:opacity-50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                            ))}
                          </div>
                        ))}
                        {displayProperties.length > propertiesToShow && (
                          <div className="pt-3 text-center">
                            <button
                              type="button"
                              onClick={() => setPropertiesToShow(prev => Math.min(prev + PROPERTIES_PAGE_SIZE, displayProperties.length))}
                              className="px-4 py-2 text-sm font-medium text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors"
                            >
                              Load more ({displayProperties.length - propertiesToShow} remaining)
                            </button>
                          </div>
                        )}
                        </>
                      )}
                    </div>
                    
                    <div className="pt-4 border-t border-slate-100">
                      <button 
                        onClick={() => setIsAddModalOpen(true)}
                        className="w-full px-4 py-3 bg-indigo-600 text-white rounded-lg font-medium text-sm hover:bg-indigo-700 flex items-center justify-center gap-2 shadow-sm transition-colors"
                      >
                        <Plus className="w-5 h-5" />
                        Add Property
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {activeTab === 'managers' && (
            <PropertyManagersPanel properties={properties} />
          )}

          {/* 2. TEMPLATES TAB */}
          {activeTab === 'templates' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Application Settings */}
              <div className="bg-white p-4 sm:p-6 rounded-lg border border-slate-200 shadow-sm h-fit">
                <div className="flex items-center gap-3 mb-6">
                  <div className="p-2 bg-blue-50 text-blue-600 rounded">
                    <Sliders className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-800">Application Template</h3>
                    <p className="text-xs text-slate-500">Configure what applicants see.</p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex items-center justify-between py-3 border-b border-slate-100">
                    <div>
                      <p className="font-medium text-slate-700">Employment History</p>
                      <p className="text-xs text-slate-500">Require current employer details</p>
                    </div>
                    <input 
                      type="checkbox" checked={appConfig.requireEmployment} 
                      onChange={(e) => setAppConfig({...appConfig, requireEmployment: e.target.checked})}
                      className="w-5 h-5 text-indigo-600 rounded focus:ring-indigo-500" 
                    />
                  </div>
                  <div className="flex items-center justify-between py-3 border-b border-slate-100">
                    <div>
                      <p className="font-medium text-slate-700">Personal References</p>
                      <p className="text-xs text-slate-500">Require at least 2 non-relatives</p>
                    </div>
                    <input 
                      type="checkbox" checked={appConfig.requireReferences} 
                      onChange={(e) => setAppConfig({...appConfig, requireReferences: e.target.checked})}
                      className="w-5 h-5 text-indigo-600 rounded focus:ring-indigo-500" 
                    />
                  </div>
                  <div className="flex items-center justify-between py-3 border-b border-slate-100">
                    <div>
                      <p className="font-medium text-slate-700">SSN / ID Verification</p>
                      <p className="text-xs text-slate-500">Collect full SSN (High Security)</p>
                    </div>
                    <input 
                      type="checkbox" checked={appConfig.requireSSN} 
                      onChange={(e) => setAppConfig({...appConfig, requireSSN: e.target.checked})}
                      className="w-5 h-5 text-indigo-600 rounded focus:ring-indigo-500" 
                    />
                  </div>
                  
                  <div className="pt-3">
                    <label className="block text-sm font-medium text-slate-700 mb-2">Application Fee ($)</label>
                    <input 
                      type="number" 
                      value={appConfig.applicationFee}
                      onChange={(e) => setAppConfig({...appConfig, applicationFee: Number(e.target.value)})}
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900" 
                    />
                  </div>
                </div>
              </div>

              {/* Lease Template Editor */}
              <div className="bg-white p-4 sm:p-6 rounded-lg border border-slate-200 shadow-sm flex flex-col min-h-[55vh] lg:min-h-[600px]">
                 <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-emerald-50 text-emerald-600 rounded">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-slate-800">Lease Agreement</h3>
                        <p className="text-xs text-slate-500">Standard template for new tenants.</p>
                      </div>
                    </div>
                    <div className="text-xs text-slate-500 bg-slate-100 px-2 py-1 rounded">
                       Use {'{{variable}}'} to insert data
                    </div>
                 </div>
                 
                 <div className="flex-1 relative">
                    <textarea 
                      value={leaseTemplate}
                      onChange={(e) => setLeaseTemplate(e.target.value)}
                      className="w-full h-full p-4 border border-slate-300 rounded-lg font-mono text-sm leading-relaxed resize-none focus:ring-2 focus:ring-indigo-500 bg-white text-slate-900"
                    />
                 </div>

                 <div className="mt-4 flex gap-2 overflow-x-auto py-2">
                    {['{{tenant_name}}', '{{rent_amount}}', '{{start_date}}', '{{due_day}}'].map(v => (
                      <span key={v} className="px-2 py-1 bg-slate-100 border border-slate-200 rounded text-xs font-mono text-slate-600 whitespace-nowrap cursor-pointer hover:bg-slate-200" title="Click to copy">
                        {v}
                      </span>
                    ))}
                 </div>
              </div>
            </div>
          )}

          {/* 3. FINANCE TAB */}
          {activeTab === 'finance' && (
            <div className="max-w-2xl space-y-6">
              {financeMessage && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                  {financeMessage}
                </div>
              )}
              <div className="bg-white p-4 sm:p-6 rounded-lg border border-slate-200 shadow-sm">
                <h3 className="text-lg font-semibold text-slate-800 mb-2 flex items-center">
                  <Calendar className="w-5 h-5 mr-2 text-indigo-600" /> Rent Collection Rules
                </h3>
                <p className="text-sm text-slate-500 mb-6">
                  {financeLoading ? 'Loading saved rules…' : 'These drive automated monthly invoices, email reminders, and late fees.'}
                </p>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Rent Due Day</label>
                    <select 
                      value={finance.dueDay}
                      onChange={(e) => setFinance({...finance, dueDay: Number(e.target.value)})}
                      className="w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                    >
                      {[1, 2, 3, 4, 5, 15].map(d => (
                        <option key={d} value={d}>{d}{d === 1 ? 'st' : d === 2 ? 'nd' : d === 3 ? 'rd' : 'th'} of the month</option>
                      ))}
                    </select>
                  </div>
                  
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Grace Period (Days)</label>
                    <input 
                      type="number" 
                      value={finance.gracePeriod}
                      onChange={(e) => setFinance({...finance, gracePeriod: Number(e.target.value)})}
                      className="w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                    />
                    <p className="text-xs text-slate-500 mt-1">Late fees trigger after this many days past due.</p>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Remind days before due</label>
                    <input
                      type="number"
                      min={0}
                      max={14}
                      value={finance.remindDaysBefore}
                      onChange={(e) => setFinance({ ...finance, remindDaysBefore: Number(e.target.value) })}
                      className="w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                    />
                    <p className="text-xs text-slate-500 mt-1">Also reminds on due day and when grace ends.</p>
                  </div>
                </div>
              </div>

              <div className="bg-white p-4 sm:p-6 rounded-lg border border-slate-200 shadow-sm">
                <h3 className="text-lg font-semibold text-slate-800 mb-6 flex items-center">
                  <AlertCircle className="w-5 h-5 mr-2 text-rose-600" /> Late Fee Configuration
                </h3>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Initial Late Fee ($)</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                      <input 
                        type="number" 
                        value={finance.lateFeeInitial}
                        onChange={(e) => setFinance({...finance, lateFeeInitial: Number(e.target.value)})}
                        className="w-full pl-8 p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                      />
                    </div>
                  </div>
                  
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Daily Late Fee ($)</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                      <input 
                        type="number" 
                        value={finance.lateFeeDaily}
                        onChange={(e) => setFinance({...finance, lateFeeDaily: Number(e.target.value)})}
                        className="w-full pl-8 p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                      />
                    </div>
                    <p className="text-xs text-slate-500 mt-1">Added each day after grace (capped at 30 days). Set 0 to disable.</p>
                  </div>
                </div>
              </div>

              <div className="bg-white p-4 sm:p-6 rounded-lg border border-slate-200 shadow-sm space-y-4">
                <h3 className="text-lg font-semibold text-slate-800">Automation</h3>
                {[
                  { key: 'autoRentCharges' as const, label: 'Create monthly rent invoices automatically' },
                  { key: 'autoReminders' as const, label: 'Email rent reminders automatically' },
                  { key: 'autoLateFees' as const, label: 'Apply late fees automatically' },
                ].map((row) => (
                  <label key={row.key} className="flex items-center gap-3 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(finance[row.key])}
                      onChange={(e) => setFinance({ ...finance, [row.key]: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    {row.label}
                  </label>
                ))}
                <div className="flex flex-wrap gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleSaveFinance}
                    disabled={financeSaving}
                    className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {financeSaving ? 'Saving…' : 'Save payment rules'}
                  </button>
                  {mode === 'admin' && (
                    <button
                      type="button"
                      onClick={handleRunRentOps}
                      disabled={financeRunning}
                      className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50"
                    >
                      {financeRunning ? 'Running…' : 'Run reminders / fees now'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'signature' && mode === 'admin' && <LandlordSignaturePanel />}

          {/* 4. BRANDING TAB */}
          {activeTab === 'branding' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8">
              <div className="bg-white p-4 sm:p-6 rounded-lg border border-slate-200 shadow-sm h-fit">
                 <h3 className="text-lg font-semibold text-slate-800 mb-6">Company Branding</h3>
                 
                 <div className="space-y-6">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-2">Company Name</label>
                      <input 
                        type="text" 
                        value={branding.companyName}
                        onChange={(e) => setBranding({...branding, companyName: e.target.value})}
                        className="w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-2">Brand Color</label>
                      <div className="flex gap-3">
                        <input 
                          type="color" 
                          value={branding.primaryColor}
                          onChange={(e) => setBranding({...branding, primaryColor: e.target.value})}
                          className="h-10 w-20 rounded border border-slate-300 cursor-pointer"
                        />
                        <div className="flex-1 p-2 bg-slate-50 border border-slate-200 rounded text-sm text-slate-600 flex items-center">
                           {branding.primaryColor}
                        </div>
                      </div>
                    </div>

                    <div>
                       <label className="block text-sm font-medium text-slate-700 mb-2">Company Logo</label>
                       <div className="border-2 border-dashed border-slate-300 rounded-lg p-8 flex flex-col items-center justify-center text-slate-500 hover:bg-slate-50 cursor-pointer transition-colors">
                          <Upload className="w-8 h-8 mb-2 text-slate-400" />
                          <span className="text-sm font-medium">Click to upload logo</span>
                          <span className="text-xs text-slate-400 mt-1">PNG, JPG (Max 2MB)</span>
                       </div>
                    </div>
                 </div>
              </div>

              {/* Preview Card */}
              <div className="bg-slate-100 p-4 sm:p-8 rounded-xl border border-slate-200 flex items-center justify-center">
                 <div className="w-full max-w-xs bg-white rounded-xl shadow-lg overflow-hidden pointer-events-none select-none transform scale-95 origin-top">
                    <div className="h-32 bg-slate-800 relative">
                       {/* Simulated Banner */}
                       <div className="absolute inset-0 opacity-50" style={{ backgroundColor: branding.primaryColor }}></div>
                       <div className="absolute bottom-4 left-4 text-white">
                          <h4 className="font-bold text-lg">{branding.companyName}</h4>
                          <p className="text-xs opacity-80">Tenant Portal</p>
                       </div>
                    </div>
                    <div className="p-4 space-y-3">
                       <div className="h-2 w-20 bg-slate-200 rounded"></div>
                       <div className="h-20 bg-slate-50 rounded border border-slate-100"></div>
                       <div 
                          className="w-full py-2 text-white rounded text-center text-xs font-bold"
                          style={{ backgroundColor: branding.primaryColor }}
                       >
                          Login
                       </div>
                    </div>
                 </div>
              </div>
            </div>
          )}

        </div>
      </div>

      {/* Edit Property Modal */}
      {isEditModalOpen && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-center justify-center p-0 sm:p-4"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="bg-white rounded-none sm:rounded-xl shadow-lg sm:max-w-md w-full h-[100dvh] sm:h-auto sm:max-h-[min(92dvh,90vh)] overflow-hidden flex flex-col">
            {/* Fixed Header */}
            <div className="flex-shrink-0 flex items-center justify-between gap-3 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 sm:pb-4 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-800">Edit Property</h3>
              <button 
                onClick={handleEditCancel}
                className="text-slate-400 hover:text-slate-600 inline-flex items-center justify-center min-h-11 min-w-11 -mr-2 rounded-lg hover:bg-slate-100 shrink-0"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            {/* Scrollable Content */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
              <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Property Name *</label>
                <input
                  type="text"
                  value={editFormData.name}
                  onChange={(e) => setEditFormData({...editFormData, name: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                  placeholder="Sunset Apartments"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Address *</label>
                <input
                  type="text"
                  value={editFormData.address}
                  onChange={(e) => setEditFormData({...editFormData, address: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                  placeholder="101 Sunset Blvd"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Area (Optional)</label>
                <select
                  value={editFormData.area}
                  onChange={(e) => setEditFormData({...editFormData, area: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                >
                  <option value="">— Select area —</option>
                  {PROPERTY_AREAS.map(area => (
                    <option key={area} value={area}>{area}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">City *</label>
                  <input
                    type="text"
                    value={editFormData.city}
                    onChange={(e) => setEditFormData({...editFormData, city: e.target.value})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    placeholder="Austin"
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">State *</label>
                  <input
                    type="text"
                    value={editFormData.state}
                    onChange={(e) => setEditFormData({...editFormData, state: e.target.value})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    placeholder="TX"
                    maxLength={2}
                  />
                </div>
              </div>
              
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-800">Doors / units</p>
                  {unitsBusy && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />}
                </div>
                <p className="text-xs text-slate-500">Manage individual doors. Building “number of units” still updates the listing count.</p>
                <ul className="divide-y divide-slate-200 bg-white rounded-lg border border-slate-200 max-h-48 overflow-y-auto">
                  {editUnits.length === 0 && !unitsBusy ? (
                    <li className="px-3 py-2 text-xs text-slate-500">No unit rows yet — add Door 1, Door 2, etc.</li>
                  ) : editUnits.map((u) => (
                    <li key={u.id} className="px-3 py-2 flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium text-slate-800 min-w-[4rem]">{u.label}</span>
                      <input
                        type="number"
                        className="w-24 border rounded px-1.5 py-1 text-xs"
                        defaultValue={u.monthlyRent}
                        title="Monthly rent"
                        onBlur={async (e) => {
                          const n = Number(e.target.value);
                          if (Number.isNaN(n) || n === u.monthlyRent) return;
                          try {
                            const updated = await api.updatePropertyUnit(u.id, { monthlyRent: n });
                            setEditUnits((prev) => prev.map((x) => (x.id === u.id ? updated : x)));
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to update rent');
                          }
                        }}
                      />
                      <select
                        className="border rounded px-1.5 py-1 text-xs"
                        value={u.status}
                        onChange={async (e) => {
                          try {
                            const updated = await api.updatePropertyUnit(u.id, { status: e.target.value });
                            setEditUnits((prev) => prev.map((x) => (x.id === u.id ? updated : x)));
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to update status');
                          }
                        }}
                      >
                        <option value="vacant">Vacant</option>
                        <option value="occupied">Occupied</option>
                        <option value="coming_soon">Coming soon</option>
                      </select>
                      <button
                        type="button"
                        className="ml-auto text-xs font-semibold text-rose-600"
                        onClick={async () => {
                          if (!window.confirm(`Delete ${u.label}?`)) return;
                          try {
                            await api.deletePropertyUnit(u.id);
                            setEditUnits((prev) => prev.filter((x) => x.id !== u.id));
                            setEditFormData((f) => ({ ...f, units: Math.max(1, (f.units || 1) - 1) }));
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Failed to delete unit');
                          }
                        }}
                      >
                        Delete
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2 items-end">
                  <input
                    className="border rounded-lg px-2 py-1.5 text-sm flex-1 min-w-[7rem]"
                    placeholder="Label e.g. Door 1"
                    value={unitLabel}
                    onChange={(e) => setUnitLabel(e.target.value)}
                  />
                  <input
                    type="number"
                    className="border rounded-lg px-2 py-1.5 text-sm w-28"
                    placeholder="Rent"
                    value={unitRent}
                    onChange={(e) => setUnitRent(e.target.value)}
                  />
                  <button
                    type="button"
                    className="px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg disabled:opacity-50"
                    disabled={!editingProperty || !unitLabel.trim() || unitsBusy}
                    onClick={async () => {
                      if (!editingProperty || !unitLabel.trim()) return;
                      setUnitsBusy(true);
                      try {
                        await api.createPropertyUnit({
                          property: editingProperty.id,
                          label: unitLabel.trim(),
                          monthlyRent: unitRent ? Number(unitRent) : editFormData.price || 0,
                          status: 'vacant',
                        });
                        setUnitLabel('');
                        await refreshEditUnits(editingProperty.id);
                        setEditFormData((f) => ({ ...f, units: Math.max(f.units || 1, editUnits.length + 1) }));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Failed to add unit');
                      } finally {
                        setUnitsBusy(false);
                      }
                    }}
                  >
                    Add unit
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Number of Units</label>
                  <input
                    type="number"
                    value={editFormData.units}
                    onChange={(e) => setEditFormData({...editFormData, units: parseInt(e.target.value) || 1})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="1"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Price($) (Optional)</label>
                  <input
                    type="number"
                    value={editFormData.price || ''}
                    onChange={(e) => setEditFormData({...editFormData, price: e.target.value ? parseFloat(e.target.value) : undefined})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Rent with utilities ($) (Optional)</label>
                  <input
                    type="number"
                    value={editFormData.price_with_utilities || ''}
                    onChange={(e) => setEditFormData({...editFormData, price_with_utilities: e.target.value ? parseFloat(e.target.value) : undefined})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.01"
                    placeholder="Same as price = all bills included"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Deposit ($)</label>
                  <input
                    type="number"
                    value={editFormData.deposit ?? ''}
                    onChange={(e) => setEditFormData({...editFormData, deposit: e.target.value ? parseFloat(e.target.value) : undefined})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.01"
                    placeholder="Defaults to monthly rent"
                  />
                </div>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Bedrooms</label>
                  <input
                    type="number"
                    value={editFormData.bedrooms}
                    onChange={(e) => setEditFormData({...editFormData, bedrooms: parseInt(e.target.value) || 2})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    placeholder="2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Bathrooms</label>
                  <input
                    type="number"
                    value={editFormData.bathrooms}
                    onChange={(e) => setEditFormData({...editFormData, bathrooms: parseFloat(e.target.value) || 2})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.5"
                    placeholder="2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Square Footage</label>
                  <input
                    type="number"
                    value={editFormData.square_footage}
                    onChange={(e) => setEditFormData({...editFormData, square_footage: parseInt(e.target.value) || 1000})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    placeholder="1000"
                  />
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={editFormData.status}
                  onChange={(e) => setEditFormData({...editFormData, status: e.target.value as 'vacant' | 'occupied' | 'coming_soon'})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                >
                  <option value="vacant">Vacant (Apply button shown)</option>
                  <option value="occupied">Occupied (Apply disabled)</option>
                  <option value="coming_soon">Coming Soon (Apply disabled)</option>
                </select>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Furnishing Type</label>
                <select
                  value={editFormData.furnishing_type}
                  onChange={(e) => setEditFormData({...editFormData, furnishing_type: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                >
                  <option value="">— Select —</option>
                  <option value="Unfurnished">Unfurnished</option>
                  <option value="Semi-furnished">Semi-furnished</option>
                  <option value="Fully-furnished">Fully-furnished</option>
                </select>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Property Details / Furnishings Breakdown (Optional)</label>
                <textarea
                  value={editFormData.furnishings_breakdown}
                  onChange={(e) => setEditFormData({...editFormData, furnishings_breakdown: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                  rows={3}
                  placeholder="One item per line, e.g.: Sofa, Dining table, Bed, Wardrobe"
                />
                <p className="text-xs text-slate-500 mt-1">List items available. One per line or comma-separated.</p>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Property Image (Optional)</label>
                
                {/* File Upload Input */}
                  <div>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleImageFileChange}
                      className="hidden"
                      id="image-upload-input"
                    />
                    <label
                      htmlFor="image-upload-input"
                      className="block w-full p-4 border-2 border-dashed border-slate-300 rounded-lg text-center cursor-pointer hover:border-indigo-400 hover:bg-indigo-50/50 transition-colors"
                    >
                      <Upload className="w-6 h-6 mx-auto mb-2 text-slate-400" />
                      <span className="text-sm font-medium text-slate-700">
                        {imageFile ? imageFile.name : 'Click to upload new image'}
                      </span>
                      <span className="block text-xs text-slate-500 mt-1">JPG, PNG, WebP (Max 5MB)</span>
                    </label>
                    {imagePreview && (
                      <div className="mt-3 relative">
                        <p className="text-xs text-slate-500 mb-1 font-medium">Current / Selected Image:</p>
                        <img 
                          src={imagePreview} 
                          alt="Property preview" 
                          className="w-full h-32 object-cover rounded-lg border border-slate-200"
                        />
                        <button
                          type="button"
                          onClick={handleRemoveImage}
                          className="absolute top-6 right-2 p-2 bg-rose-500 text-white rounded-full hover:bg-rose-600"
                          title="Remove Image"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
              </div>
              </div>
            </div>
            
            {/* Fixed Footer */}
            <div className="flex-shrink-0 flex flex-wrap gap-3 px-4 pt-3 sm:p-6 sm:pt-4 border-t border-slate-200 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-6">
              <button
                onClick={handleEditCancel}
                className="flex-1 min-h-11 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleEditSave}
                disabled={isSaving}
                className="flex-1 min-h-11 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Save Changes'
                )}
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {/* Add Property Modal */}
      {isAddModalOpen && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-center justify-center p-0 sm:p-4"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="bg-white rounded-none sm:rounded-xl shadow-lg sm:max-w-md w-full h-[100dvh] sm:h-auto sm:max-h-[min(92dvh,90vh)] overflow-hidden flex flex-col">
            {/* Fixed Header */}
            <div className="flex-shrink-0 flex items-center justify-between gap-3 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:p-6 sm:pb-4 border-b border-slate-200">
              <h3 className="text-lg font-bold text-slate-800">Add New Property</h3>
              <button 
                onClick={handleAddCancel}
                className="text-slate-400 hover:text-slate-600 inline-flex items-center justify-center min-h-11 min-w-11 -mr-2 rounded-lg hover:bg-slate-100 shrink-0"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            {/* Scrollable Content */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
              <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Property Name *</label>
                <input
                  type="text"
                  value={addFormData.name}
                  onChange={(e) => setAddFormData({...addFormData, name: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                  placeholder="Sunset Apartments"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Address *</label>
                <input
                  type="text"
                  value={addFormData.address}
                  onChange={(e) => setAddFormData({...addFormData, address: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                  placeholder="101 Sunset Blvd"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Area (Optional)</label>
                <select
                  value={addFormData.area}
                  onChange={(e) => setAddFormData({...addFormData, area: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                >
                  <option value="">— Select area —</option>
                  {PROPERTY_AREAS.map(area => (
                    <option key={area} value={area}>{area}</option>
                  ))}
                </select>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">City *</label>
                  <input
                    type="text"
                    value={addFormData.city}
                    onChange={(e) => setAddFormData({...addFormData, city: e.target.value})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    placeholder="Austin"
                  />
                </div>
                
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">State *</label>
                  <input
                    type="text"
                    value={addFormData.state}
                    onChange={(e) => setAddFormData({...addFormData, state: e.target.value})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    placeholder="TX"
                    maxLength={2}
                  />
                </div>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Number of Units</label>
                  <input
                    type="number"
                    value={addFormData.units}
                    onChange={(e) => setAddFormData({...addFormData, units: parseInt(e.target.value) || 1})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="1"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Price($) (Optional)</label>
                  <input
                    type="number"
                    value={addFormData.price || ''}
                    onChange={(e) => setAddFormData({...addFormData, price: e.target.value ? parseFloat(e.target.value) : undefined})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Rent with utilities ($) (Optional)</label>
                  <input
                    type="number"
                    value={addFormData.price_with_utilities || ''}
                    onChange={(e) => setAddFormData({...addFormData, price_with_utilities: e.target.value ? parseFloat(e.target.value) : undefined})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.01"
                    placeholder="Same as price = all bills included"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Deposit ($)</label>
                  <input
                    type="number"
                    value={addFormData.deposit ?? ''}
                    onChange={(e) => setAddFormData({...addFormData, deposit: e.target.value ? parseFloat(e.target.value) : undefined})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.01"
                    placeholder="Defaults to monthly rent"
                  />
                </div>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Bedrooms</label>
                  <input
                    type="number"
                    value={addFormData.bedrooms}
                    onChange={(e) => setAddFormData({...addFormData, bedrooms: parseInt(e.target.value) || 2})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    placeholder="2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Bathrooms</label>
                  <input
                    type="number"
                    value={addFormData.bathrooms}
                    onChange={(e) => setAddFormData({...addFormData, bathrooms: parseFloat(e.target.value) || 2})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    step="0.5"
                    placeholder="2"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">Square Footage</label>
                  <input
                    type="number"
                    value={addFormData.square_footage}
                    onChange={(e) => setAddFormData({...addFormData, square_footage: parseInt(e.target.value) || 1000})}
                    className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                    min="0"
                    placeholder="1000"
                  />
                </div>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={addFormData.status}
                  onChange={(e) => setAddFormData({...addFormData, status: e.target.value as 'vacant' | 'occupied' | 'coming_soon'})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                >
                  <option value="vacant">Vacant (Apply button shown)</option>
                  <option value="occupied">Occupied (Apply disabled)</option>
                  <option value="coming_soon">Coming Soon (Apply disabled)</option>
                </select>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Furnishing Type</label>
                <select
                  value={addFormData.furnishing_type}
                  onChange={(e) => setAddFormData({...addFormData, furnishing_type: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                >
                  <option value="">— Select —</option>
                  <option value="Unfurnished">Unfurnished</option>
                  <option value="Semi-furnished">Semi-furnished</option>
                  <option value="Fully-furnished">Fully-furnished</option>
                </select>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Property Details / Furnishings Breakdown (Optional)</label>
                <textarea
                  value={addFormData.furnishings_breakdown}
                  onChange={(e) => setAddFormData({...addFormData, furnishings_breakdown: e.target.value})}
                  className="w-full p-2 border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
                  rows={3}
                  placeholder="One item per line, e.g.: Sofa, Dining table, Bed, Wardrobe"
                />
                <p className="text-xs text-slate-500 mt-1">List items available. One per line or comma-separated.</p>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">Property Image (Optional)</label>
                
                <div>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleAddImageFileChange}
                    className="hidden"
                    id="add-image-upload-input"
                  />
                  <label
                    htmlFor="add-image-upload-input"
                    className="block w-full p-4 border-2 border-dashed border-slate-300 rounded-lg text-center cursor-pointer hover:border-indigo-400 hover:bg-indigo-50/50 transition-colors"
                  >
                    <Upload className="w-6 h-6 mx-auto mb-2 text-slate-400" />
                    <span className="text-sm font-medium text-slate-700">
                      {addImageFile ? addImageFile.name : 'Click to upload image'}
                    </span>
                    <span className="block text-xs text-slate-500 mt-1">JPG, PNG, WebP (Max 5MB)</span>
                  </label>
                  {addImagePreview && (
                    <div className="mt-3 relative">
                      <p className="text-xs text-slate-500 mb-1 font-medium">Selected Image:</p>
                      <img 
                        src={addImagePreview} 
                        alt="Property preview" 
                        className="w-full h-32 object-cover rounded-lg border border-slate-200"
                      />
                      <button
                        type="button"
                        onClick={handleRemoveAddImage}
                        className="absolute top-6 right-2 p-2 bg-rose-500 text-white rounded-full hover:bg-rose-600"
                        title="Remove Image"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
              </div>
            </div>
            
            {/* Fixed Footer */}
            <div className="flex-shrink-0 flex flex-wrap gap-3 px-4 pt-3 sm:p-6 sm:pt-4 border-t border-slate-200 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-6">
              <button
                onClick={handleAddCancel}
                className="flex-1 min-h-11 px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                onClick={handleAddProperty}
                disabled={isSaving}
                className="flex-1 min-h-11 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Creating...
                  </>
                ) : (
                  'Add Property'
                )}
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {/* Confirmation Modal */}
      <Modal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal({ ...confirmModal, isOpen: false })}
        title={confirmModal.title}
        message={confirmModal.message}
        type="confirm"
        onConfirm={confirmModal.onConfirm}
        confirmText="Confirm"
        cancelText="Cancel"
      />
    </div>
  );
};

export default SettingsView;