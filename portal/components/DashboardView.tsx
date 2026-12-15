
// import React from 'react';
// import { 
//   BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, 
//   PieChart, Pie, Cell 
// } from 'recharts';
// import { DollarSign, AlertCircle, CheckCircle2, Users, FileText, Building2, Home, Settings } from 'lucide-react';
// import { Tenant, Payment, MaintenanceRequest, TenantStatus, Property } from '../types';

// interface DashboardProps {
//   tenants: Tenant[];
//   payments: Payment[];
//   maintenance: MaintenanceRequest[];
//   properties: Property[];
//   onReviewApplications: () => void;
// }

// const DashboardView: React.FC<DashboardProps> = ({ tenants, payments, maintenance, properties, onReviewApplications }) => {
//   // Derived Metrics
//   const totalRevenue = payments
//     .filter(p => p.status === 'Paid')
//     .reduce((acc, curr) => acc + curr.amount, 0);
  
//   const overdueAmount = tenants.reduce((acc, curr) => acc + curr.balance, 0);
  
//   const occupancyRate = Math.round((tenants.filter(t => t.status === TenantStatus.ACTIVE).length / tenants.length) * 100) || 0;
  
//   const openTickets = maintenance.filter(m => m.status !== 'Resolved').length;
//   const newApplications = tenants.filter(t => t.status === TenantStatus.APPLICANT).length;

//   // Chart Data
//   const revenueData = [
//     { name: 'Jan', amount: 4000 },
//     { name: 'Feb', amount: 3500 },
//     { name: 'Mar', amount: 4200 },
//     { name: 'Apr', amount: 3800 },
//     { name: 'May', amount: totalRevenue }, // Simulating current month
//   ];

//   const ticketData = [
//     { name: 'Open', value: maintenance.filter(m => m.status === 'Open').length },
//     { name: 'In Progress', value: maintenance.filter(m => m.status === 'In Progress').length },
//     { name: 'Resolved', value: maintenance.filter(m => m.status === 'Resolved').length },
//   ];

//   const COLORS = ['#ef4444', '#f59e0b', '#10b981'];

//   return (
//     <div className="space-y-6 animate-fade-in">
//       {newApplications > 0 && (
//         <div className="bg-blue-600 text-white p-4 rounded-xl shadow-md flex items-center justify-between">
//            <div className="flex items-center gap-3">
//               <div className="p-2 bg-white/20 rounded-lg"><FileText className="w-5 h-5"/></div>
//               <div>
//                  <p className="font-bold">New Applications Received</p>
//                  <p className="text-sm text-blue-100">You have {newApplications} pending application(s) to review.</p>
//               </div>
//            </div>
//            <button 
//              onClick={onReviewApplications}
//              className="px-4 py-2 bg-white text-blue-600 font-bold rounded-lg hover:bg-blue-50 text-sm"
//            >
//               Review Now
//            </button>
//         </div>
//       )}

//       <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
//         <StatCard 
//           title="Monthly Revenue" 
//           value={`$${totalRevenue.toLocaleString()}`} 
//           icon={DollarSign} 
//           color="text-emerald-600" 
//           bg="bg-emerald-50"
//         />
//         <StatCard 
//           title="Outstanding Rent" 
//           value={`$${overdueAmount.toLocaleString()}`} 
//           icon={AlertCircle} 
//           color="text-rose-600" 
//           bg="bg-rose-50"
//         />
//         <StatCard 
//           title="Occupancy Rate" 
//           value={`${occupancyRate}%`} 
//           icon={Users} 
//           color="text-blue-600" 
//           bg="bg-blue-50"
//         />
//         <StatCard 
//           title="Open Tickets" 
//           value={openTickets.toString()} 
//           icon={CheckCircle2} 
//           color="text-orange-600" 
//           bg="bg-orange-50"
//         />
//       </div>

//       <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
//         <div className="lg:col-span-2 bg-white p-6 rounded-xl shadow-sm border border-slate-200">
//           <h3 className="text-lg font-semibold text-slate-800 mb-4">Revenue Overview</h3>
//           <div className="h-64">
//             <ResponsiveContainer width="100%" height="100%">
//               <BarChart data={revenueData}>
//                 <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
//                 <XAxis dataKey="name" stroke="#64748b" />
//                 <YAxis stroke="#64748b" />
//                 <Tooltip 
//                   contentStyle={{ backgroundColor: '#fff', borderRadius: '8px', border: '1px solid #e2e8f0' }}
//                 />
//                 <Bar dataKey="amount" fill="#6366f1" radius={[4, 4, 0, 0]} />
//               </BarChart>
//             </ResponsiveContainer>
//           </div>
//         </div>

//         <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
//           <h3 className="text-lg font-semibold text-slate-800 mb-4">Maintenance Status</h3>
//           <div className="h-64">
//             <ResponsiveContainer width="100%" height="100%">
//               <PieChart>
//                 <Pie
//                   data={ticketData}
//                   cx="50%"
//                   cy="50%"
//                   innerRadius={60}
//                   outerRadius={80}
//                   paddingAngle={5}
//                   dataKey="value"
//                 >
//                   {ticketData.map((entry, index) => (
//                     <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
//                   ))}
//                 </Pie>
//                 <Tooltip />
//               </PieChart>
//             </ResponsiveContainer>
//             <div className="flex justify-center gap-4 mt-2 text-xs text-slate-600">
//               <div className="flex items-center"><span className="w-2 h-2 rounded-full bg-rose-500 mr-1"></span>Open</div>
//               <div className="flex items-center"><span className="w-2 h-2 rounded-full bg-amber-500 mr-1"></span>In Progress</div>
//               <div className="flex items-center"><span className="w-2 h-2 rounded-full bg-emerald-500 mr-1"></span>Resolved</div>
//             </div>
//           </div>
//         </div>
//       </div>

//       {/* Property Portfolio Section */}
//       <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
//         <div className="flex items-center justify-between mb-4">
//           <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
//             <Building2 className="w-5 h-5 text-indigo-600" />
//             Property Portfolio
//           </h3>
//           <a 
//             href="#settings" 
//             onClick={(e) => {
//               e.preventDefault();
//               window.location.hash = 'settings';
//             }}
//             className="text-sm text-indigo-600 hover:text-indigo-700 font-medium flex items-center gap-1"
//           >
//             Manage Properties
//             <Settings className="w-4 h-4" />
//           </a>
//         </div>
//         {properties.length === 0 ? (
//           <div className="text-center py-8 text-slate-500">
//             <Home className="w-12 h-12 mx-auto mb-3 text-slate-300" />
//             <p>No properties yet. Add your first property in Settings.</p>
//           </div>
//         ) : (
//           <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
//             {properties.slice(0, 6).map(prop => (
//               <div key={prop.id} className="bg-slate-50 rounded-lg border border-slate-200 overflow-hidden hover:shadow-md transition-shadow">
//                 {prop.image ? (
//                   <div className="h-32 bg-slate-200 overflow-hidden">
//                     <img 
//                       src={prop.image} 
//                       alt={prop.name}
//                       className="w-full h-full object-cover"
//                       onError={(e) => {
//                         (e.target as HTMLImageElement).style.display = 'none';
//                         (e.target as HTMLImageElement).parentElement!.innerHTML = '<div class="w-full h-full flex items-center justify-center"><Home class="w-8 h-8 text-slate-400" /></div>';
//                       }}
//                     />
//                   </div>
//                 ) : (
//                   <div className="h-32 bg-slate-200 flex items-center justify-center">
//                     <Home className="w-8 h-8 text-slate-400" />
//                   </div>
//                 )}
//                 <div className="p-4">
//                   <h4 className="font-bold text-slate-800 mb-1">{prop.name}</h4>
//                   <p className="text-sm text-slate-600 mb-2">{prop.address}, {prop.city}, {prop.state}</p>
//                   <div className="flex items-center gap-2 text-xs">
//                     <span className="px-2 py-1 bg-indigo-100 text-indigo-700 rounded font-medium">
//                       {prop.units} {prop.units === 1 ? 'Unit' : 'Units'}
//                     </span>
//                   </div>
//                 </div>
//               </div>
//             ))}
//           </div>
//         )}
//         {properties.length > 6 && (
//           <div className="mt-4 text-center">
//             <p className="text-sm text-slate-500">
//               Showing 6 of {properties.length} properties. 
//               <a 
//                 href="#settings" 
//                 onClick={(e) => {
//                   e.preventDefault();
//                   window.location.hash = 'settings';
//                 }}
//                 className="text-indigo-600 hover:text-indigo-700 font-medium ml-1"
//               >
//                 View all
//               </a>
//             </p>
//           </div>
//         )}
//       </div>

//       {/* Action Required Section */}
//       <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
//         <h3 className="text-lg font-semibold text-slate-800 mb-4">Action Required</h3>
//         <div className="space-y-3">
//           {tenants.filter(t => t.balance > 0).map(t => (
//             <div key={t.id} className="flex items-center justify-between p-3 bg-rose-50 rounded-lg border border-rose-100">
//               <div className="flex items-center gap-3">
//                 <AlertCircle className="w-5 h-5 text-rose-500" />
//                 <div>
//                   <p className="font-medium text-slate-800">Overdue Rent: {t.name}</p>
//                   <p className="text-sm text-slate-600">{t.propertyUnit} • Due: ${t.balance}</p>
//                 </div>
//               </div>
//               <button className="px-3 py-1 text-sm font-medium text-rose-700 bg-white border border-rose-200 rounded hover:bg-rose-50">
//                 Send Notice
//               </button>
//             </div>
//           ))}
//         </div>
//       </div>
//     </div>
//   );
// };

// const StatCard = ({ title, value, icon: Icon, color, bg }: any) => (
//   <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200 flex items-center gap-4">
//     <div className={`p-3 rounded-lg ${bg}`}>
//       <Icon className={`w-6 h-6 ${color}`} />
//     </div>
//     <div>
//       <p className="text-sm font-medium text-slate-600">{title}</p>
//       <p className="text-2xl font-bold text-slate-900">{value}</p>
//     </div>
//   </div>
// );

// export default DashboardView;

import React, { useState, useEffect, useMemo } from 'react';
import { 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, 
  PieChart, Pie, Cell, Legend
} from 'recharts';
import { DollarSign, AlertCircle, CheckCircle2, Users, FileText, Building2, Home, Settings, TrendingUp, ChevronRight, ArrowUpRight, ArrowDownRight, Clock, Zap, X, MapPin, Bed, Bath, Maximize, BarChart3, Receipt } from 'lucide-react';
import { Tenant, Payment, MaintenanceRequest, TenantStatus, Property, IncomeStatementSummary, OperatingExpense } from '../types';
import Modal from './Modal';
import { useOnLiveChange } from '../utils/useLiveChanges';
import ViewportPortal from './ViewportPortal';
import { api } from '../services/api';
import { formatDateMMDDYYYY, formatRelativeTimeAgo } from '../utils/date';
import { CATEGORY_LABELS, PORTFOLIO_DISPLAY_ORDER, getPropertyGroupKeyFromProperty, propertiesForPortfolioDisplay, sortPropertiesForPortfolioDisplay } from '../utils/propertyGrouping';
import { formatTenantPropertyLabel } from '../utils/propertyLabel';
import { isRentCollectionResident } from '../utils/tenantStatus';

interface DashboardProps {
  tenants: Tenant[];
  payments: Payment[];
  maintenance: MaintenanceRequest[];
  properties: Property[];
  onReviewApplications: () => void;
  onNavigateToSettings?: () => void;
  onNavigateToTenants?: () => void;
  onNavigateToPayments?: () => void;
  onNavigateToMaintenance?: () => void;
  onNavigateToIncomeStatement?: () => void;
}

const DASHBOARD_LISTING_AREAS = PORTFOLIO_DISPLAY_ORDER;

const DashboardView: React.FC<DashboardProps> = ({ tenants, payments, maintenance, properties, onReviewApplications, onNavigateToSettings, onNavigateToTenants, onNavigateToPayments, onNavigateToMaintenance, onNavigateToIncomeStatement }) => {
  // Derived Metrics
  const totalRevenue = payments
    .filter(p => p.status === 'Paid')
    .reduce((acc, curr) => acc + curr.amount, 0);
  
  const overdueAmount = tenants
    .filter(t => isRentCollectionResident(t.status) && t.balance > 0)
    .reduce((acc, curr) => acc + curr.balance, 0);
  
  const occupancyRate = Math.round((tenants.filter(t => t.status === TenantStatus.ACTIVE).length / tenants.length) * 100) || 0;
  
  const openTickets = maintenance.filter(m => m.status !== 'Resolved').length;
  const newApplications = tenants.filter(t => t.status === TenantStatus.APPLICANT).length;

  // Send Reminders Modal State
  const [showSendRemindersModal, setShowSendRemindersModal] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [selectedNoticeType, setSelectedNoticeType] = useState<string>('Notice of Late Rent');
  const [isSendingNotice, setIsSendingNotice] = useState(false);
  const [showActivityLog, setShowActivityLog] = useState(false);
  const [activityLogRows, setActivityLogRows] = useState<any[]>([]);
  const [activityLogLoading, setActivityLogLoading] = useState(false);
  const [activityLogError, setActivityLogError] = useState<string | null>(null);

  const openFullActivityLog = async () => {
    setShowActivityLog(true);
    setActivityLogLoading(true);
    setActivityLogError(null);
    try {
      const rows = await api.getActivityLogs();
      setActivityLogRows(Array.isArray(rows) ? rows : []);
    } catch (e) {
      setActivityLogError(e instanceof Error ? e.message : 'Could not load activity log');
      setActivityLogRows([]);
    } finally {
      setActivityLogLoading(false);
    }
  };
  const [modalState, setModalState] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'info' as 'success' | 'error' | 'info' | 'warning',
  });
  
  // Property Modal State
  const [showPropertyModal, setShowPropertyModal] = useState(false);
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);

  // Property filters (dashboard Properties section)
  const [filterBedrooms, setFilterBedrooms] = useState<number | ''>('');
  const [filterBathrooms, setFilterBathrooms] = useState<number | ''>('');
  const [filterStatus, setFilterStatus] = useState<'' | 'occupied' | 'vacant' | 'coming_soon'>('');
  const [filterArea, setFilterArea] = useState('');
  const [appliedFilterBedrooms, setAppliedFilterBedrooms] = useState<number | ''>('');
  const [appliedFilterBathrooms, setAppliedFilterBathrooms] = useState<number | ''>('');
  const [appliedFilterStatus, setAppliedFilterStatus] = useState<'' | 'occupied' | 'vacant' | 'coming_soon'>('');
  const [appliedFilterArea, setAppliedFilterArea] = useState('');
  const DASHBOARD_PROPERTIES_PAGE_SIZE = 6;
  const [dashboardPropertiesToShow, setDashboardPropertiesToShow] = useState(DASHBOARD_PROPERTIES_PAGE_SIZE);
  const [pnlSummary, setPnlSummary] = useState<IncomeStatementSummary | null>(null);
  const [pnlLoading, setPnlLoading] = useState(true);
  const [managerExpenses, setManagerExpenses] = useState<OperatingExpense[]>([]);

  useEffect(() => {
    let cancelled = false;
    setPnlLoading(true);
    api.getIncomeStatement(undefined, { summary: true })
      .then((data) => {
        if (!cancelled) setPnlSummary(data);
      })
      .catch(() => {
        if (!cancelled) setPnlSummary(null);
      })
      .finally(() => {
        if (!cancelled) setPnlLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const year = new Date().getFullYear();
    api.getOperatingExpenses({ year, limit: 8 })
      .then((rows) => {
        if (!cancelled) setManagerExpenses(rows);
      })
      .catch(() => {
        if (!cancelled) setManagerExpenses([]);
      });
    return () => { cancelled = true; };
  }, []);

  useOnLiveChange(['payments', 'expenses', 'properties'], () => {
    api.getIncomeStatement(undefined, { summary: true }).then(setPnlSummary).catch(() => {});
  });
  useOnLiveChange(['expenses'], () => {
    api.getOperatingExpenses({ year: new Date().getFullYear(), limit: 8 }).then(setManagerExpenses).catch(() => {});
  });
  // Responsive state for chart labels and sizing
  const [screenSize, setScreenSize] = useState({
    isXLarge: typeof window !== 'undefined' && window.innerWidth >= 1280,
    isLarge: typeof window !== 'undefined' && window.innerWidth >= 1024,
    isMedium: typeof window !== 'undefined' && window.innerWidth >= 640,
    isSmall: typeof window !== 'undefined' && window.innerWidth < 640,
  });
  
  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      setScreenSize({
        isXLarge: w >= 1280,
        isLarge: w >= 1024,
        isMedium: w >= 640,
        isSmall: w < 640,
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const overdueTenants = tenants.filter(t => isRentCollectionResident(t.status) && t.balance > 0);
  const tenantsMap = tenants.reduce(
    (acc, t) => ({ ...acc, [String(t.id)]: t }),
    {} as Record<string, Tenant>,
  );

  const paymentTenantName = (p: Payment) =>
    p.tenantName || tenantsMap[String(p.tenantId)]?.name || 'Tenant';

  const dashboardAreaOptions = DASHBOARD_LISTING_AREAS;

  const filteredDashboardProperties = useMemo(() => {
    let list = sortPropertiesForPortfolioDisplay(propertiesForPortfolioDisplay(properties));
    if (appliedFilterBedrooms !== '') list = list.filter(p => Math.round(Number(p.bedrooms ?? 2)) === appliedFilterBedrooms);
    if (appliedFilterBathrooms !== '') list = list.filter(p => Math.round(Number(p.bathrooms ?? 2)) === appliedFilterBathrooms);
    if (appliedFilterStatus !== '') list = list.filter(p => (p.status ?? 'vacant') === appliedFilterStatus);
    if (appliedFilterArea) {
      list = list.filter(p => getPropertyGroupKeyFromProperty(p) === appliedFilterArea);
    }
    return list;
  }, [properties, appliedFilterBedrooms, appliedFilterBathrooms, appliedFilterStatus, appliedFilterArea]);

  const dashboardByBuilding = useMemo(() => {
    const map = new Map<string, Property[]>();
    for (const p of filteredDashboardProperties) {
      const k = getPropertyGroupKeyFromProperty(p);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(p);
    }
    const keys = [
      ...PORTFOLIO_DISPLAY_ORDER.filter((k) => map.has(k)),
      ...[...map.keys()].filter((k) => !PORTFOLIO_DISPLAY_ORDER.includes(k)),
    ];
    return keys.map((groupKey) => ({ groupKey, items: map.get(groupKey)! }));
  }, [filteredDashboardProperties]);

  useEffect(() => {
    setDashboardPropertiesToShow(DASHBOARD_PROPERTIES_PAGE_SIZE);
  }, [appliedFilterBedrooms, appliedFilterBathrooms, appliedFilterStatus, appliedFilterArea]);

  const applyDashboardFilters = () => {
    setAppliedFilterBedrooms(filterBedrooms);
    setAppliedFilterBathrooms(filterBathrooms);
    setAppliedFilterStatus(filterStatus);
    setAppliedFilterArea(filterArea.trim() || '');
  };

  const clearDashboardFilters = () => {
    setFilterBedrooms('');
    setFilterBathrooms('');
    setFilterStatus('');
    setFilterArea('');
    setAppliedFilterBedrooms('');
    setAppliedFilterBathrooms('');
    setAppliedFilterStatus('');
    setAppliedFilterArea('');
  };

  // Generate Recent Activity from real system data
  const getRecentActivity = () => {
    const activities: Array<{
      id: string;
      type: 'payment' | 'application' | 'maintenance' | 'tenant';
      icon: typeof DollarSign | typeof FileText | typeof AlertCircle | typeof Users;
      iconColor: string;
      iconBg: string;
      title: string;
      subtitle: string;
      time: string;
      date: Date;
    }> = [];

    // Add recent payments
    payments
      .filter(p => p.status === 'Paid')
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 5)
      .forEach(p => {
        const tenant = tenantsMap[String(p.tenantId)];
        const name = paymentTenantName(p);
        const unit = p.tenantPropertyUnit || tenant?.propertyUnit || '';
        const paymentDate = new Date(p.date);
        activities.push({
          id: `payment-${p.id}`,
          type: 'payment',
          icon: DollarSign,
          iconColor: 'text-emerald-600',
          iconBg: 'bg-emerald-100',
          title: `Payment received from ${name}`,
          subtitle: `${unit ? `${unit} • ` : ''}$${p.amount.toLocaleString()}`,
          time: formatRelativeTimeAgo(paymentDate),
          date: paymentDate,
        });
      });

    // Add recent applications
    tenants
      .filter(t => t.status === TenantStatus.APPLICANT)
      .slice(0, 3)
      .forEach(t => {
        const appDate = t.applicationData?.submissionDate 
          ? new Date(t.applicationData.submissionDate)
          : new Date(); // Fallback to current date if no submission date
        activities.push({
          id: `application-${t.id}`,
          type: 'application',
          icon: FileText,
          iconColor: 'text-blue-600',
          iconBg: 'bg-blue-100',
          title: 'New application submitted',
          subtitle: `${formatTenantPropertyLabel(t)} • ${t.name}`,
          time: formatRelativeTimeAgo(appDate),
          date: appDate,
        });
      });

    // Add recent maintenance updates
    maintenance
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 5)
      .forEach(m => {
        const tenant = tenantsMap[m.tenantId];
        if (tenant) {
          const maintDate = new Date(m.createdAt);
          activities.push({
            id: `maintenance-${m.id}`,
            type: 'maintenance',
            icon: AlertCircle,
            iconColor: 'text-amber-600',
            iconBg: 'bg-amber-100',
            title: `Maintenance ticket ${m.status.toLowerCase()}`,
            subtitle: `${formatTenantPropertyLabel(tenant)} • ${m.category}`,
            time: formatRelativeTimeAgo(maintDate),
            date: maintDate,
          });
        }
      });

    // Add recent tenant moves (active tenants with recent lease start)
    tenants
      .filter(t => t.status === TenantStatus.ACTIVE && t.leaseStart)
      .map(t => ({
        tenant: t,
        date: new Date(t.leaseStart),
      }))
      .filter(item => {
        const daysSince = (Date.now() - item.date.getTime()) / (1000 * 60 * 60 * 24);
        return daysSince >= 0 && daysSince <= 30;
      })
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .slice(0, 3)
      .forEach(item => {
        activities.push({
          id: `tenant-${item.tenant.id}`,
          type: 'tenant',
          icon: Users,
          iconColor: 'text-indigo-600',
          iconBg: 'bg-indigo-100',
          title: 'New tenant moved in',
          subtitle: `${formatTenantPropertyLabel(item.tenant)} • ${item.tenant.name}`,
          time: formatRelativeTimeAgo(item.date),
          date: item.date,
        });
      });

    // Sort all activities by date (most recent first) and return top 4
    return activities
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .slice(0, 4);
  };

  const recentActivity = getRecentActivity();

  // Occupancy = occupied doors / capacity, capped at 100%.
  // Never match on a bare shared street alone for single-unit cards — multi-door
  // buildings reuse the same address (e.g. "6835 Avenue Q"), which used to yield 300%.
  const calculatePropertyOccupancy = (property: Property): number => {
    const capacity = Math.max(Number(property.units) || 0, 1);
    const name = (property.name || '').toLowerCase().trim();
    const addr = (property.address || '').toLowerCase().trim();
    const streetOnly = addr.split(',')[0].trim();
    const nameExpanded = name.replace(/\bave\b/g, 'avenue');

    const addressShared = properties.some(
      (p) =>
        p.id !== property.id &&
        (p.address || '').toLowerCase().trim() === addr,
    );

    const unitLabelMatch = name.match(/\bunit\s*([a-z0-9]+)\b/i);
    const unitLabel = unitLabelMatch?.[1]?.toLowerCase() || null;

    const tenantMatches = (unit: string): boolean => {
      if (!unit) return false;

      // Strongest: tenant string is / contains this property's name
      if (name && (unit === name || unit.includes(name))) return true;
      if (nameExpanded !== name && unit.includes(nameExpanded)) return true;

      // Unit letter/number from property name (Unit A / Unit 1)
      if (unitLabel) {
        const unitToken = new RegExp(`\\bunit\\s*${unitLabel}\\b`, 'i');
        if (unitToken.test(unit) || unit === unitLabel) return true;
      }

      // Multi-unit parent rollup: count anyone on this street / full address
      if (capacity > 1) {
        if (addr && (unit === addr || unit.includes(addr))) return true;
        if (streetOnly && unit.includes(streetOnly)) return true;
        return false;
      }

      // Single-door: address only when unique to this record (not shared with siblings)
      if (addr && !addressShared) {
        if (unit === addr || unit.includes(addr) || (streetOnly && unit.includes(streetOnly))) {
          return true;
        }
      }

      return false;
    };

    const matched = tenants.filter(
      (t) => t.status === TenantStatus.ACTIVE && tenantMatches((t.propertyUnit || '').toLowerCase().trim()),
    );

    // Single-door listing: occupied or vacant
    if (capacity === 1) {
      return matched.length > 0 ? 100 : 0;
    }

    return Math.min(100, Math.round((matched.length / capacity) * 100));
  };

  // Handle Send Notice
  const handleSendNotice = async () => {
    if (!selectedTenantId || !selectedNoticeType) return;
    
    setIsSendingNotice(true);
    try {
      const response = await api.generateLegalNotice(selectedTenantId, selectedNoticeType);
      setModalState({
        isOpen: true,
        title: response.notice_email_sent === false ? 'Notice Created, Email Not Sent' : 'Notice Sent',
        message: response.notice_email_sent === false
          ? `Notice was created (Document ID: ${response.id}) but the email could not be delivered to the resident. Please check email configuration (e.g. SendGrid API key and from-address).`
          : `Notice sent successfully to tenant! Document ID: ${response.id}`,
        type: response.notice_email_sent === false ? 'info' : 'success',
      });
      setShowSendRemindersModal(false);
      setSelectedTenantId('');
      setSelectedNoticeType('Notice of Late Rent');
    } catch (error) {
      console.error('Error sending notice:', error);
      setModalState({
        isOpen: true,
        title: 'Send Notice Error',
        message: error instanceof Error ? error.message : 'Failed to send notice',
        type: 'error',
      });
    } finally {
      setIsSendingNotice(false);
    }
  };

  // Chart Data - Calculate monthly revenue from actual payment data
  const getMonthlyRevenue = () => {
    const now = new Date();
    const months = [];
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    
    // Get last 5 months including current month
    for (let i = 4; i >= 0; i--) {
      const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const monthIndex = date.getMonth();
      const monthName = monthNames[monthIndex];
      
      // Calculate revenue for this month from paid payments
      const monthRevenue = payments
        .filter(p => {
          if (p.status !== 'Paid') return false;
          const paymentDate = new Date(p.date);
          return paymentDate.getMonth() === monthIndex && paymentDate.getFullYear() === date.getFullYear();
        })
        .reduce((acc, p) => acc + p.amount, 0);
      
      months.push({
        name: monthName,
        amount: monthRevenue,
        trend: i === 0 ? 'up' : (monthRevenue > 0 ? 'up' : 'down')
      });
    }
    
    return months;
  };

  const revenueData = getMonthlyRevenue();

  const ticketData = [
    { name: 'Open', value: maintenance.filter(m => m.status === 'Open').length, color: '#ef4444' },
    { name: 'In Progress', value: maintenance.filter(m => m.status === 'In Progress').length, color: '#f59e0b' },
    { name: 'Resolved', value: maintenance.filter(m => m.status === 'Resolved').length, color: '#10b981' },
  ];

  // Quick Actions
  const quickActions = [
    { icon: FileText, label: 'Add Property', color: 'bg-indigo-500', href: '#settings' },
    { icon: Users, label: 'View Tenants', color: 'bg-emerald-500', href: '#tenants' },
    { icon: DollarSign, label: 'Record Payment', color: 'bg-amber-500', href: '#payments' },
    { icon: AlertCircle, label: 'Create Ticket', color: 'bg-rose-500', href: '#maintenance' },
  ];

  const COLORS = ['#ef4444', '#f59e0b', '#10b981'];

  return (
    <div className="space-y-5 sm:space-y-6 lg:space-y-8 animate-fade-in w-full min-w-0">
      {/* Welcome Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 sm:gap-4 pb-4 sm:pb-5 border-b-2 border-slate-100">
        <div className="w-full lg:w-auto min-w-0">
          <h1 className="text-xl sm:text-2xl lg:text-3xl xl:text-4xl font-bold bg-gradient-to-r from-slate-900 via-indigo-900 to-purple-900 bg-clip-text text-transparent tracking-tight mb-1 sm:mb-2">
            Overview
          </h1>
          <p className="text-slate-600 text-sm sm:text-base font-medium leading-relaxed">Welcome back! Here's what's happening with your properties today.</p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3 w-full lg:w-auto lg:flex-shrink-0">
          <button 
            onClick={onReviewApplications}
            className={`relative min-h-[44px] px-4 sm:px-5 py-2.5 sm:py-3 rounded-xl font-bold text-sm transition-all focus:outline-none focus:ring-4 focus:ring-indigo-500/30 ${
              newApplications > 0 
                ? 'bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 text-white shadow-xl shadow-blue-500/30 hover:shadow-2xl group' 
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
            aria-label={newApplications > 0 ? `Review ${newApplications} new applications` : 'No new applications'}
          >
            {newApplications > 0 ? (
              <span className="flex items-center gap-2 sm:gap-3">
                <FileText className="w-4 h-4 sm:w-5 sm:h-5" />
                <span className="hidden sm:inline">Review Applications ({newApplications})</span>
                <span className="sm:hidden">Review ({newApplications})</span>
                <span className="absolute -top-2 -right-2 bg-red-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full animate-pulse opacity-0 group-hover:opacity-100 transition-opacity duration-200 whitespace-nowrap">
                  HURRY!
                </span>
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" />
                <span className="hidden sm:inline">No New Applications</span>
                <span className="sm:hidden">No New</span>
              </span>
            )}
          </button>
        </div>
      </div>

      {/* P&L / NOI snapshot → income statement */}
      <button
        type="button"
        onClick={() => onNavigateToIncomeStatement?.()}
        disabled={!onNavigateToIncomeStatement}
        className="dash-pnl-banner w-full text-left hover:shadow-md transition-shadow disabled:cursor-default"
      >
        <div className="flex flex-col gap-4 w-full">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="dash-stat-icon dash-stat-icon--teal flex-shrink-0">
                <BarChart3 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
                  Portfolio NOI · {pnlSummary?.year ?? new Date().getFullYear()}
                </p>
                {pnlLoading ? (
                  <p className="text-sm text-slate-500 mt-1">Loading P&amp;L snapshot…</p>
                ) : pnlSummary ? (
                  <>
                    <p className="text-lg sm:text-2xl font-bold text-stone-900 truncate">
                      {pnlSummary.portfolio.netIncome >= 0 ? '' : '−'}
                      ${Math.abs(pnlSummary.portfolio.netIncome).toLocaleString()} NOI
                    </p>
                    <p className="text-xs text-stone-500 mt-0.5 break-words">
                      Income ${pnlSummary.portfolio.totalIncome.toLocaleString()} · Expenses ${pnlSummary.portfolio.totalExpenses.toLocaleString()}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-slate-600 mt-1">Open the full income statement for portfolio P&amp;L</p>
                )}
              </div>
            </div>
            <span className="text-sm font-semibold text-indigo-600 flex items-center gap-1 flex-shrink-0">
              Full statement <ChevronRight className="w-4 h-4" />
            </span>
          </div>

          {!pnlLoading && pnlSummary && pnlSummary.portfolio.totalIncome > 0 && (
            <div className="space-y-2">
              <div className="flex h-3 rounded-full overflow-hidden bg-slate-200 shadow-inner">
                <div
                  className="bg-gradient-to-r from-rose-400 to-rose-500 transition-all duration-700"
                  style={{
                    width: `${Math.min(100, (pnlSummary.portfolio.totalExpenses / pnlSummary.portfolio.totalIncome) * 100)}%`,
                  }}
                  title={`Expenses: ${((pnlSummary.portfolio.totalExpenses / pnlSummary.portfolio.totalIncome) * 100).toFixed(1)}% of income`}
                />
                <div
                  className={`flex-1 transition-all duration-700 ${pnlSummary.portfolio.netIncome >= 0 ? 'bg-gradient-to-r from-emerald-400 to-teal-500' : 'bg-gradient-to-r from-rose-600 to-rose-700'}`}
                  title={`NOI: ${((pnlSummary.portfolio.netIncome / pnlSummary.portfolio.totalIncome) * 100).toFixed(1)}% of income`}
                />
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] sm:text-xs text-slate-600 font-medium">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-rose-400" />
                  Expenses
                </span>
                <span className="flex items-center gap-1.5">
                  <span className={`w-2.5 h-2.5 rounded-sm ${pnlSummary.portfolio.netIncome >= 0 ? 'bg-emerald-500' : 'bg-rose-600'}`} />
                  NOI
                </span>
                <span className="text-slate-400">
                  {((pnlSummary.portfolio.netIncome / pnlSummary.portfolio.totalIncome) * 100).toFixed(1)}% margin
                </span>
              </div>
            </div>
          )}

          {pnlLoading && (
            <div className="h-3 rounded-full bg-slate-200 animate-pulse" />
          )}
        </div>
      </button>

      {managerExpenses.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2 min-w-0">
              <div className="dash-stat-icon dash-stat-icon--amber flex-shrink-0">
                <Receipt className="w-4 h-4" />
              </div>
              <h3 className="font-bold text-slate-900 text-sm sm:text-base">Recent Expenses</h3>
            </div>
            {onNavigateToIncomeStatement && (
              <button
                type="button"
                onClick={onNavigateToIncomeStatement}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 flex items-center gap-1 min-h-[40px] flex-shrink-0"
              >
                View all <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="space-y-2">
            {managerExpenses.slice(0, 5).map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2.5 hover:bg-slate-50">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800 truncate">
                    {e.propertyName || 'Property'}
                    {e.unitLabel ? ` · ${e.unitLabel}` : ''}
                    {' · '}{CATEGORY_LABELS[e.category] || e.category}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {formatDateMMDDYYYY(e.date)}{e.notes ? ` · ${e.notes}` : ''}
                    {e.createdByName ? ` · ${e.createdByName}` : ''}
                  </p>
                </div>
                <p className="text-sm font-bold text-rose-700 flex-shrink-0 tabular-nums">${(e.amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick Actions */}
      <div className="grid grid-cols-2 md:grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-3 lg:gap-4">
        {quickActions.map((action, index) => (
          <a
            key={index}
            href={action.href}
            onClick={(e) => {
              e.preventDefault();
              if (action.label === 'Add Property' && onNavigateToSettings) {
                onNavigateToSettings();
              } else if (action.label === 'View Tenants' && onNavigateToTenants) {
                onNavigateToTenants();
              } else if (action.label === 'Record Payment' && onNavigateToPayments) {
                onNavigateToPayments();
              } else if (action.label === 'Create Ticket' && onNavigateToMaintenance) {
                onNavigateToMaintenance();
              } else {
                window.location.hash = action.href.replace('#', '');
              }
            }}
            className="group min-w-0 bg-white/95 backdrop-blur-sm p-3 min-[360px]:p-4 sm:p-5 lg:p-6 rounded-xl sm:rounded-2xl border-2 border-slate-200 hover:border-indigo-300 hover:shadow-xl hover:shadow-indigo-500/10 transition-all duration-300 transform hover:-translate-y-1 sm:hover:-translate-y-1.5 focus:outline-none focus:ring-4 focus:ring-indigo-500/20"
            aria-label={`Quick action: ${action.label}`}
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4">
              <div className={`${action.color} p-2.5 sm:p-3 lg:p-3.5 rounded-lg sm:rounded-xl text-white group-hover:scale-110 transition-transform duration-300 shadow-lg`}>
                <action.icon className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-slate-900 text-sm sm:text-base truncate">{action.label}</p>
                <p className="text-xs text-slate-500 mt-0.5 sm:mt-1 font-medium hidden sm:block">Quick action</p>
              </div>
              <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5 text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-1 transition-all hidden sm:block flex-shrink-0" />
            </div>
          </a>
        ))}
      </div>

      {/* Main Stats Grid */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4 lg:gap-5">
        <div className="bg-gradient-to-br from-white via-emerald-50/30 to-white p-3.5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl border-2 border-slate-200 shadow-lg shadow-emerald-500/5 hover:shadow-xl hover:shadow-emerald-500/10 hover:border-emerald-200 transition-all duration-300 group min-w-0">
          <div className="flex items-start justify-between gap-2 mb-3 sm:mb-5">
            <div className="p-2 sm:p-3.5 lg:p-4 flex-shrink-0 bg-gradient-to-br from-emerald-100 to-emerald-200 rounded-xl sm:rounded-2xl shadow-md">
              <DollarSign className="w-5 h-5 sm:w-7 sm:h-7 lg:w-8 lg:h-8 text-emerald-700" />
            </div>
            <span className="text-[10px] sm:text-xs font-bold px-2 sm:px-3 py-1 sm:py-1.5 truncate min-w-0 bg-emerald-100 text-emerald-700 rounded-full border border-emerald-200">
              +12.5%
            </span>
          </div>
          <h3 className="text-xl sm:text-3xl font-bold text-slate-900 mb-1 sm:mb-2 tracking-tight tabular-nums break-words">${totalRevenue.toLocaleString()}</h3>
          <p className="text-slate-600 text-xs sm:text-sm font-semibold mb-3 sm:mb-4">Monthly Revenue</p>
          <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t-2 border-slate-100 flex items-center text-xs text-slate-600 font-medium">
            <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 sm:mr-2 text-emerald-600 flex-shrink-0" />
            <span className="truncate">On track for monthly target</span>
          </div>
        </div>

        <div className="relative bg-gradient-to-br from-white via-rose-50/30 to-white p-3.5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl border-2 border-slate-200 shadow-lg shadow-rose-500/5 hover:shadow-xl hover:shadow-rose-500/10 hover:border-rose-300 transition-all duration-300 group min-w-0">
          {overdueAmount > 0 && (
            <div className="absolute -top-3 -right-3 bg-red-500 text-white text-[10px] font-bold px-2.5 py-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-200 shadow-lg animate-pulse flex items-center gap-1 z-10">
              <Clock className="w-3 h-3" />
              HURRY!
            </div>
          )}
          <div className="flex items-start justify-between gap-2 mb-3 sm:mb-5">
            <div className="p-2 sm:p-3.5 lg:p-4 flex-shrink-0 bg-gradient-to-br from-rose-100 to-rose-200 rounded-xl sm:rounded-2xl shadow-md group-hover:scale-110 transition-transform duration-300">
              <AlertCircle className="w-5 h-5 sm:w-7 sm:h-7 lg:w-8 lg:h-8 text-rose-700" />
            </div>
            <span className="text-[10px] sm:text-xs font-bold px-2 sm:px-3 py-1 sm:py-1.5 truncate min-w-0 bg-rose-100 text-rose-700 rounded-full border border-rose-200 group-hover:bg-rose-200 group-hover:border-rose-300 transition-colors">
              <span className="hidden sm:inline">Needs Attention</span>
              <span className="sm:hidden">Attention</span>
            </span>
          </div>
          <h3 className="text-xl sm:text-3xl font-bold text-slate-900 mb-1 sm:mb-2 tracking-tight tabular-nums break-words">${overdueAmount.toLocaleString()}</h3>
          <p className="text-slate-600 text-xs sm:text-sm font-semibold mb-3 sm:mb-4">Outstanding Rent</p>
          <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t-2 border-slate-100">
            <button 
              onClick={() => setShowSendRemindersModal(true)}
              className="relative min-h-[40px] text-xs font-bold text-rose-600 hover:text-rose-700 flex items-center group-hover:gap-2 transition-all focus:outline-none focus:ring-2 focus:ring-rose-500/30 rounded px-1"
            >
              <span className="hidden sm:inline">Send Reminders</span>
              <span className="sm:hidden">Reminders</span>
              <ArrowUpRight className="w-3.5 h-3.5 ml-1 group-hover:animate-pulse" />
            </button>
          </div>
        </div>

        <div className="bg-gradient-to-br from-white via-blue-50/30 to-white p-3.5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl border-2 border-slate-200 shadow-lg shadow-blue-500/5 hover:shadow-xl hover:shadow-blue-500/10 hover:border-blue-200 transition-all duration-300 group min-w-0">
          <div className="flex items-start justify-between gap-2 mb-3 sm:mb-5">
            <div className="p-2 sm:p-3.5 lg:p-4 flex-shrink-0 bg-gradient-to-br from-blue-100 to-blue-200 rounded-xl sm:rounded-2xl shadow-md">
              <Users className="w-5 h-5 sm:w-7 sm:h-7 lg:w-8 lg:h-8 text-blue-700" />
            </div>
            <span className="text-[10px] sm:text-xs font-bold px-2 sm:px-3 py-1 sm:py-1.5 truncate min-w-0 bg-blue-100 text-blue-700 rounded-full border border-blue-200">
              Optimal
            </span>
          </div>
          <h3 className="text-xl sm:text-3xl font-bold text-slate-900 mb-1 sm:mb-2 tracking-tight tabular-nums break-words">{occupancyRate}%</h3>
          <p className="text-slate-600 text-xs sm:text-sm font-semibold mb-3 sm:mb-4">Occupancy Rate</p>
          <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t-2 border-slate-100 flex items-center gap-2 sm:gap-3">
            <div className="flex-1 bg-slate-200 rounded-full h-2 overflow-hidden shadow-inner">
              <div 
                className="bg-gradient-to-r from-blue-500 to-blue-600 h-full rounded-full transition-all duration-700 shadow-sm"
                style={{ width: `${Math.min(100, Math.max(0, occupancyRate))}%` }}
              ></div>
            </div>
            <span className="text-xs text-slate-600 font-bold whitespace-nowrap">{tenants.filter(t => t.status === TenantStatus.ACTIVE).length} active</span>
          </div>
        </div>

        <div className="relative bg-gradient-to-br from-white via-amber-50/30 to-white p-3.5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl border-2 border-slate-200 shadow-lg shadow-amber-500/5 hover:shadow-xl hover:shadow-amber-500/10 hover:border-amber-300 transition-all duration-300 group min-w-0">
          {openTickets > 0 && (
            <div className="absolute -top-3 -right-3 bg-orange-500 text-white text-[10px] font-bold px-2.5 py-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-200 shadow-lg animate-pulse flex items-center gap-1 z-10">
              <Zap className="w-3 h-3" />
              HURRY!
            </div>
          )}
          <div className="flex items-start justify-between gap-2 mb-3 sm:mb-5">
            <div className="p-2 sm:p-3.5 lg:p-4 flex-shrink-0 bg-gradient-to-br from-amber-100 to-amber-200 rounded-xl sm:rounded-2xl shadow-md group-hover:scale-110 transition-transform duration-300">
              <CheckCircle2 className="w-5 h-5 sm:w-7 sm:h-7 lg:w-8 lg:h-8 text-amber-700" />
            </div>
            <span className={`text-[10px] sm:text-xs font-bold px-2 sm:px-3 py-1 sm:py-1.5 truncate min-w-0 rounded-full border transition-colors ${
              openTickets > 3 ? 'bg-rose-100 text-rose-700 border-rose-200 group-hover:bg-rose-200 group-hover:border-rose-300' : 'bg-amber-100 text-amber-700 border-amber-200 group-hover:bg-amber-200 group-hover:border-amber-300'
            }`}>
              {openTickets > 3 ? 'High' : 'Normal'}
            </span>
          </div>
          <h3 className="text-xl sm:text-3xl font-bold text-slate-900 mb-1 sm:mb-2 tracking-tight tabular-nums break-words">{openTickets}</h3>
          <p className="text-slate-600 text-xs sm:text-sm font-semibold mb-3 sm:mb-4">Open Tickets</p>
          <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t-2 border-slate-100">
            <button 
              onClick={() => {
                if (onNavigateToMaintenance) {
                  onNavigateToMaintenance();
                } else {
                  window.location.hash = 'maintenance';
                  window.dispatchEvent(new HashChangeEvent('hashchange'));
                }
              }}
              className="min-h-[40px] text-xs font-bold text-amber-600 hover:text-amber-700 flex items-center group-hover:gap-2 transition-all focus:outline-none focus:ring-2 focus:ring-amber-500/30 rounded px-1"
            >
              <span className="hidden sm:inline">View All Tickets</span>
              <span className="sm:hidden">View All</span>
              <ArrowUpRight className="w-3.5 h-3.5 ml-1 group-hover:animate-pulse" />
            </button>
          </div>
        </div>
      </div>

      {/* Charts Section */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-5 lg:gap-6">
        {/* Revenue Chart */}
        <div className="xl:col-span-2 bg-white p-4 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200 shadow-sm overflow-hidden min-w-0">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 sm:mb-6 gap-3 sm:gap-0">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-800">Revenue Overview</h3>
              <p className="text-xs sm:text-sm text-slate-600">Monthly revenue performance</p>
            </div>
            <div className="flex items-center gap-2 text-xs sm:text-sm">
              <div className="flex items-center">
                <div className="w-2 h-2 bg-indigo-500 rounded-full mr-2"></div>
                <span className="text-slate-600">Revenue</span>
              </div>
            </div>
          </div>
          <div className="h-48 sm:h-64 xl:h-72 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={revenueData} margin={{ top: 12, right: screenSize.isSmall ? 4 : 12, left: screenSize.isSmall ? -8 : 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis 
                  dataKey="name" 
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#64748b', fontSize: screenSize.isSmall ? 10 : 12 }}
                  interval={screenSize.isSmall ? 'preserveStartEnd' : 0}
                  minTickGap={screenSize.isSmall ? 4 : 8}
                />
                <YAxis 
                  axisLine={false}
                  tickLine={false}
                  width={screenSize.isSmall ? 40 : 56}
                  tick={{ fill: '#64748b', fontSize: screenSize.isSmall ? 10 : 12 }}
                  tickFormatter={(value) => `$${value / 1000}k`}
                />
                <Tooltip 
                  contentStyle={{ 
                    backgroundColor: 'white',
                    border: '1px solid #e2e8f0',
                    borderRadius: '10px',
                    boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
                  }}
                  formatter={(value) => [`$${value}`, 'Revenue']}
                  labelFormatter={(label) => `Month: ${label}`}
                />
                <Bar 
                  dataKey="amount" 
                  fill="url(#colorRevenue)"
                  radius={[8, 8, 0, 0]}
                  animationDuration={2000}
                />
                <defs>
                  <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.9}/>
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0.2}/>
                  </linearGradient>
                </defs>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Maintenance Pie Chart */}
        <div className="bg-white p-4 sm:p-5 rounded-xl sm:rounded-2xl border border-slate-200 shadow-sm overflow-hidden min-w-0">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 sm:mb-6 gap-3 sm:gap-0">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-800">Maintenance Status</h3>
              <p className="text-xs sm:text-sm text-slate-600">Ticket distribution</p>
            </div>
            <div className="text-xs sm:text-sm text-slate-500">
              Total: {maintenance.length}
            </div>
          </div>
          <div className="h-52 sm:h-64 xl:h-72 relative w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={ticketData}
                  cx="50%"
                  cy="50%"
                  innerRadius={screenSize.isSmall ? 45 : screenSize.isLarge ? 58 : 52}
                  outerRadius={screenSize.isSmall ? 62 : screenSize.isLarge ? 78 : 68}
                  paddingAngle={2}
                  dataKey="value"
                  label={screenSize.isXLarge ? ({ name, percent }) => `${name}: ${(percent * 100).toFixed(0)}%` : false}
                  labelLine={screenSize.isXLarge}
                >
                  {ticketData.map((entry, index) => (
                    <Cell 
                      key={`cell-${index}`} 
                      fill={entry.color}
                      strokeWidth={2}
                    />
                  ))}
                </Pie>
                <Tooltip 
                  formatter={(value) => [value, 'Tickets']}
                  contentStyle={{ 
                    backgroundColor: 'white',
                    border: '1px solid #e2e8f0',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 text-center">
              <div className="text-xl sm:text-2xl font-bold text-slate-800">{openTickets}</div>
              <div className="text-xs sm:text-sm text-slate-500">Open</div>
            </div>
          </div>
          <div className="flex flex-wrap justify-center gap-3 sm:gap-4 lg:gap-6 mt-3 sm:mt-4">
            {ticketData.map((item, index) => (
              <div key={index} className="flex items-center gap-1.5 sm:gap-2">
                <div 
                  className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full flex-shrink-0"
                  style={{ backgroundColor: item.color }}
                ></div>
                <span className="text-xs sm:text-sm text-slate-600">{item.name}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Property Portfolio Section */}
      <div className="bg-white p-4 sm:p-5 lg:p-6 rounded-xl sm:rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 sm:mb-6 gap-3 sm:gap-0">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-slate-800 flex items-center gap-2">
              <Building2 className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600" />
              Property Portfolio
            </h3>
            <p className="text-xs sm:text-sm text-slate-600">Manage your properties and units</p>
          </div>
          <button
            onClick={() => {
              if (onNavigateToSettings) {
                onNavigateToSettings();
              } else {
                window.location.hash = 'settings';
                // Fallback: trigger hashchange event
                window.dispatchEvent(new HashChangeEvent('hashchange'));
              }
            }}
            className="group flex items-center gap-2 min-h-[40px] px-3 sm:px-4 py-1.5 sm:py-2 bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100 transition-colors text-sm sm:text-base"
          >
            <Settings className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            <span className="hidden sm:inline">Manage Properties</span>
            <span className="sm:hidden">Manage</span>
            <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 group-hover:translate-x-1 transition-transform hidden sm:block" />
          </button>
        </div>

        {properties.length > 0 && (
          <div className="dash-filter-bar flex flex-wrap items-center gap-2 sm:gap-3 mb-4 p-3 bg-slate-50 rounded-xl border border-slate-200">
            <span className="text-xs font-semibold text-slate-500 uppercase w-full sm:w-auto">Filter</span>
            <select
              value={filterBedrooms === '' ? '' : String(filterBedrooms)}
              onChange={e => setFilterBedrooms(e.target.value === '' ? '' : Number(e.target.value))}
              className="text-sm rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[40px] text-slate-800 min-w-0 flex-1 sm:flex-none sm:min-w-[8.5rem]"
            >
              <option value="">Bedrooms: Any</option>
              {[1, 2, 3, 4, 5].map(n => (
                <option key={n} value={n}>{n} bedroom{n !== 1 ? 's' : ''}</option>
              ))}
            </select>
            <select
              value={filterBathrooms === '' ? '' : String(filterBathrooms)}
              onChange={e => setFilterBathrooms(e.target.value === '' ? '' : Number(e.target.value))}
              className="text-sm rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[40px] text-slate-800 min-w-0 flex-1 sm:flex-none sm:min-w-[8.5rem]"
            >
              <option value="">Bathrooms: Any</option>
              {[1, 2, 3, 4].map(n => (
                <option key={n} value={n}>{n} bathroom{n !== 1 ? 's' : ''}</option>
              ))}
            </select>
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value as '' | 'occupied' | 'vacant' | 'coming_soon')}
              className="text-sm rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[40px] text-slate-800 min-w-0 flex-1 sm:flex-none sm:min-w-[8.5rem]"
            >
              <option value="">Status: Any</option>
              <option value="vacant">Vacant</option>
              <option value="occupied">Occupied</option>
              <option value="coming_soon">Coming Soon</option>
            </select>
            <select
              value={filterArea}
              onChange={e => setFilterArea(e.target.value)}
              className="text-sm rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 min-h-[40px] text-slate-800 min-w-0 flex-1 sm:flex-none sm:min-w-[9rem]"
            >
              <option value="">Area: Any</option>
              {dashboardAreaOptions.map(area => (
                <option key={area} value={area}>{area}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={applyDashboardFilters}
              className="px-3 py-1.5 min-h-[40px] bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg"
            >
              Apply
            </button>
            {(appliedFilterBedrooms !== '' || appliedFilterBathrooms !== '' || appliedFilterStatus !== '' || appliedFilterArea !== '') && (
              <button
                type="button"
                onClick={clearDashboardFilters}
                className="px-3 py-1.5 min-h-[40px] bg-slate-200 hover:bg-slate-300 text-slate-700 text-sm font-medium rounded-lg"
              >
                Clear filters
              </button>
            )}
          </div>
        )}
        
        {properties.length === 0 ? (
          <div className="text-center py-8 sm:py-12 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50 px-4">
            <div className="w-12 h-12 sm:w-16 sm:h-16 mx-auto mb-3 sm:mb-4 bg-slate-100 rounded-full flex items-center justify-center">
              <Home className="w-6 h-6 sm:w-8 sm:h-8 text-slate-400" />
            </div>
            <h4 className="text-base sm:text-lg font-semibold text-slate-700 mb-1 sm:mb-2">No Properties Yet</h4>
            <p className="text-sm sm:text-base text-slate-500 mb-3 sm:mb-4">Add your first property to get started</p>
            <button className="px-4 sm:px-6 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 transition-colors text-sm sm:text-base">
              Add Property
            </button>
          </div>
        ) : filteredDashboardProperties.length === 0 ? (
          <div className="text-center py-8 sm:py-12 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50 px-4">
            <p className="text-slate-600 font-medium">No properties match the current filters.</p>
            <button
              type="button"
              onClick={clearDashboardFilters}
              className="mt-3 text-sm font-medium text-indigo-600 hover:text-indigo-700"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <>
            <div className="space-y-8">
              {dashboardByBuilding.map(({ groupKey, items }) => {
                const shownIds = new Set(
                  filteredDashboardProperties.slice(0, dashboardPropertiesToShow).map((p) => p.id)
                );
                const visible = items.filter((p) => shownIds.has(p.id));
                if (visible.length === 0) return null;
                return (
                <section key={groupKey}>
                  <h4 className="text-base sm:text-lg font-bold text-slate-800 mb-3 pb-2 border-b border-slate-100">{groupKey}</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
              {visible.map(prop => (
                <div 
                  key={prop.id} 
                  className="group bg-gradient-to-b from-white to-slate-50 rounded-xl border border-slate-200 overflow-hidden hover:shadow-xl hover:border-slate-300 transition-all duration-300 min-w-0"
                >
                  <div className="relative h-40 sm:h-44 xl:h-48 overflow-hidden">
                    {prop.image ? (
                      <img 
                        src={prop.image} 
                        alt={prop.name}
                        className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-slate-200 to-slate-300 flex items-center justify-center">
                        <Home className="w-12 h-12 text-slate-400" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
                    <div className="absolute top-4 right-4 bg-white/90 backdrop-blur-sm px-3 py-1 rounded-full text-sm font-bold text-slate-800">
                      {prop.units} {prop.units === 1 ? 'Unit' : 'Units'}
                    </div>
                  </div>
                  <div className="p-4 sm:p-5">
                    <h4 className="font-bold text-slate-800 text-base sm:text-lg mb-1 sm:mb-2 group-hover:text-indigo-600 transition-colors truncate">
                      {prop.name}
                    </h4>
                    <p className="text-sm text-slate-600 mb-3 sm:mb-4 line-clamp-2">
                      {prop.address}, {prop.city}, {prop.state}
                    </p>
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between pt-3 sm:pt-4 border-t border-slate-100">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${prop.status === 'occupied' ? 'bg-rose-100 text-rose-700' : prop.status === 'coming_soon' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                          {prop.status === 'occupied' ? 'Occupied' : prop.status === 'coming_soon' ? 'Coming Soon' : 'Vacant'}
                        </span>
                        <span className="text-sm text-slate-500">
                          Occupancy: <span className="font-semibold text-slate-700">{calculatePropertyOccupancy(prop)}%</span>
                        </span>
                      </div>
                      <button 
                        onClick={() => {
                          setSelectedProperty(prop);
                          setShowPropertyModal(true);
                        }}
                        className="text-sm font-medium text-indigo-600 hover:text-indigo-700 flex items-center gap-1 transition-colors self-start sm:self-auto flex-shrink-0 min-h-[40px] sm:min-h-0"
                      >
                        View Details
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
                  </div>
                </section>
                );
              })}
            </div>
            
            {filteredDashboardProperties.length > dashboardPropertiesToShow && (
              <div className="mt-6 pt-6 border-t border-slate-200 text-center flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setDashboardPropertiesToShow(prev => Math.min(prev + DASHBOARD_PROPERTIES_PAGE_SIZE, filteredDashboardProperties.length))}
                  className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-2.5 bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100 transition-colors font-medium"
                >
                  Load more ({filteredDashboardProperties.length - dashboardPropertiesToShow} remaining)
                  <ChevronRight className="w-4 h-4" />
                </button>
                {onNavigateToSettings && (
                  <button
                    type="button"
                    onClick={onNavigateToSettings}
                    className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-2.5 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors font-medium text-sm"
                  >
                    View all in Settings
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Action Required & Recent Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5 lg:gap-6">
        {/* Action Required */}
        <div className="relative bg-white p-4 sm:p-5 lg:p-6 rounded-xl sm:rounded-2xl border border-slate-200 shadow-sm hover:shadow-lg hover:border-rose-200 transition-all duration-200 group">
          {overdueTenants.length > 0 && (
            <div className="absolute -top-3 -right-3 bg-red-500 text-white text-[10px] font-bold px-3 py-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-200 shadow-lg animate-pulse flex items-center gap-1.5 z-10">
              <Clock className="w-3 h-3" />
              HURRY!
            </div>
          )}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 sm:mb-6 gap-3 sm:gap-0">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-800 flex items-center gap-2">
                Action Required
                {overdueTenants.length > 0 && (
                  <Clock className="w-4 h-4 text-rose-500 group-hover:animate-pulse" />
                )}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600">Items needing your attention</p>
            </div>
            <span className="px-2.5 sm:px-3 py-1 bg-rose-100 text-rose-700 text-xs sm:text-sm font-medium rounded-full group-hover:bg-rose-200 group-hover:scale-105 transition-all duration-200">
              {overdueTenants.length} items
            </span>
          </div>
          
          <div className="space-y-3 sm:space-y-4">
            {overdueTenants.slice(0, 3).map(t => (
              <div key={t.id} className="relative p-3 sm:p-4 bg-gradient-to-r from-rose-50/50 to-white rounded-xl border border-rose-100 hover:border-rose-300 hover:shadow-lg transition-all duration-200 group">
                <div className="absolute -top-2 -right-2 bg-red-500 text-white text-[9px] font-bold px-2 py-0.5 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-200 shadow-md animate-pulse flex items-center gap-1 z-10">
                  <Clock className="w-2.5 h-2.5" />
                  HURRY
                </div>
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-0">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                    <div className="p-1.5 sm:p-2 bg-rose-100 rounded-lg flex-shrink-0 group-hover:bg-rose-200 group-hover:scale-110 transition-all duration-200">
                      <AlertCircle className="w-4 h-4 sm:w-5 sm:h-5 text-rose-600" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-800 text-sm sm:text-base truncate">{t.name}</p>
                      <p className="text-xs sm:text-sm text-slate-600 truncate">{formatTenantPropertyLabel(t)} • Due: ${t.balance}</p>
                    </div>
                  </div>
                  <button 
                    onClick={() => {
                      setSelectedTenantId(t.id);
                      setShowSendRemindersModal(true);
                    }}
                    className="w-full sm:w-auto opacity-100 sm:opacity-0 sm:group-hover:opacity-100 px-3 py-1.5 min-h-[40px] bg-white border border-rose-200 text-rose-700 rounded-lg hover:bg-rose-50 hover:border-rose-300 hover:shadow-md text-xs sm:text-sm font-medium transition-all"
                  >
                    Send Notice
                  </button>
                </div>
              </div>
            ))}
            
            {overdueTenants.length === 0 && (
              <div className="text-center py-8">
                <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto mb-3" />
                <p className="text-slate-600">All caught up! No pending actions.</p>
              </div>
            )}
          </div>
          
          {overdueTenants.length > 3 && (
            <div className="mt-6 pt-4 border-t border-slate-200">
              <button className="w-full py-2.5 text-slate-600 hover:text-slate-800 font-medium rounded-lg hover:bg-slate-50 transition-colors">
                View All Actions ({overdueTenants.length})
              </button>
            </div>
          )}
        </div>

        {/* Recent Activity */}
        <div className="bg-white p-4 sm:p-5 lg:p-6 rounded-xl sm:rounded-2xl border border-slate-200 shadow-sm">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 sm:mb-6 gap-3 sm:gap-0">
            <div>
              <h3 className="text-base sm:text-lg font-bold text-slate-800">Recent Activity</h3>
              <p className="text-xs sm:text-sm text-slate-600">Latest updates across properties</p>
            </div>
            <span className="px-2.5 sm:px-3 py-1 bg-slate-100 text-slate-700 text-xs sm:text-sm font-medium rounded-full">
              Today
            </span>
          </div>
          
          <div className="space-y-3 sm:space-y-4">
            {recentActivity.length > 0 ? (
              recentActivity.map((activity) => {
                const IconComponent = activity.icon;
                return (
                  <div key={activity.id} className="flex items-center gap-2 sm:gap-3 p-2.5 sm:p-3 hover:bg-slate-50 rounded-xl transition-colors">
                    <div className={`p-1.5 sm:p-2 ${activity.iconBg} rounded-lg flex-shrink-0`}>
                      <IconComponent className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${activity.iconColor}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-slate-800 text-sm sm:text-base truncate">{activity.title}</p>
                      <p className="text-xs sm:text-sm text-slate-500 truncate">{activity.subtitle}</p>
                    </div>
                    <span className="text-xs text-slate-500 whitespace-nowrap flex-shrink-0">{activity.time}</span>
                  </div>
                );
              })
            ) : (
              <div className="text-center py-8">
                <p className="text-slate-500 text-sm">No recent activity to display</p>
              </div>
            )}
          </div>
          
          <div className="mt-4 sm:mt-6 pt-3 sm:pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => void openFullActivityLog()}
              className="w-full py-2 sm:py-2.5 text-slate-600 hover:text-slate-800 font-medium rounded-lg hover:bg-slate-50 transition-colors text-sm sm:text-base"
            >
              View Full Activity Log
            </button>
          </div>
        </div>
      </div>

      {showActivityLog && (
        <ViewportPortal>
          <div
            className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm"
            style={{ position: 'fixed', inset: 0 }}
            onClick={() => setShowActivityLog(false)}
          >
            <div
              className="bg-white rounded-none sm:rounded-xl shadow-2xl w-full sm:max-w-2xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(88dvh,90vh)] overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-200 flex-shrink-0">
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-slate-800">Activity Log</h3>
                  <p className="text-xs text-slate-500">Recent staff actions across the portal</p>
                </div>
                <button type="button" onClick={() => setShowActivityLog(false)} className="text-slate-400 hover:text-slate-700 text-sm font-medium min-h-[44px] px-3 -mr-2 flex-shrink-0">
                  Close
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-2">
                {activityLogLoading && (
                  <p className="text-sm text-slate-500 text-center py-8">Loading activity…</p>
                )}
                {activityLogError && (
                  <p className="text-sm text-rose-600 text-center py-4">{activityLogError}</p>
                )}
                {!activityLogLoading && !activityLogError && activityLogRows.length === 0 && (
                  <p className="text-sm text-slate-500 text-center py-8">No activity recorded yet.</p>
                )}
                {activityLogRows.map((row) => (
                  <div key={row.id} className="rounded-lg border border-slate-100 bg-slate-50/80 px-3 py-2.5">
                    <p className="text-sm font-medium text-slate-800 break-words">{row.summary || row.action}</p>
                    <p className="text-xs text-slate-500 mt-0.5 break-words">
                      {row.actor_label || 'System'}
                      {row.tenant_name ? ` · ${row.tenant_name}` : ''}
                      {row.created_at ? ` · ${formatRelativeTimeAgo(row.created_at)}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </ViewportPortal>
      )}

      {/* Property Details Modal */}
      {showPropertyModal && selectedProperty && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200"
          style={{ position: 'fixed', inset: 0 }}
          onClick={() => setShowPropertyModal(false)}
        >
          <div
            className="bg-white rounded-none sm:rounded-xl shadow-2xl w-full sm:max-w-2xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 p-4 sm:p-6 border-b border-slate-200 bg-gradient-to-r from-indigo-50 to-white flex-shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 bg-indigo-100 text-indigo-600 rounded-lg flex-shrink-0">
                  <Building2 className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-lg sm:text-xl font-bold text-slate-800 break-words">{selectedProperty.name}</h3>
                  <p className="text-xs sm:text-sm text-slate-500">Property Details</p>
                  <span className={`inline-block mt-1 text-xs font-semibold px-2 py-0.5 rounded-full ${selectedProperty.status === 'occupied' ? 'bg-rose-100 text-rose-700' : selectedProperty.status === 'coming_soon' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {selectedProperty.status === 'occupied' ? 'Occupied' : selectedProperty.status === 'coming_soon' ? 'Coming Soon' : 'Vacant'}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setShowPropertyModal(false)}
                className="text-slate-400 hover:text-slate-600 hover:bg-slate-100 p-1.5 rounded-lg transition-colors flex-shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[44px]"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
              <div className="space-y-6">
                {/* Property Image */}
                {selectedProperty.image && (
                  <div className="relative h-48 sm:h-64 rounded-lg overflow-hidden border border-slate-200">
                    <img
                      src={selectedProperty.image}
                      alt={selectedProperty.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                {/* Property Information Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                  {/* Location */}
                  <div className="flex items-start gap-3 p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="p-2 bg-white rounded-lg">
                      <MapPin className="w-5 h-5 text-indigo-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-slate-500 uppercase mb-1">Location</p>
                      <p className="text-sm sm:text-base font-medium text-slate-800 break-words">
                        {selectedProperty.address}
                      </p>
                      <p className="text-sm text-slate-600">
                        {selectedProperty.city}, {selectedProperty.state}
                      </p>
                    </div>
                  </div>

                  {/* Units */}
                  <div className="flex items-start gap-3 p-4 bg-slate-50 rounded-lg border border-slate-200">
                    <div className="p-2 bg-white rounded-lg">
                      <Building2 className="w-5 h-5 text-indigo-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-slate-500 uppercase mb-1">Units</p>
                      <p className="text-sm sm:text-base font-bold text-slate-800">
                        {selectedProperty.units} {selectedProperty.units === 1 ? 'Unit' : 'Units'}
                      </p>
                    </div>
                  </div>

                  {/* Bedrooms */}
                  {selectedProperty.bedrooms && (
                    <div className="flex items-start gap-3 p-4 bg-slate-50 rounded-lg border border-slate-200">
                      <div className="p-2 bg-white rounded-lg">
                        <Bed className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-500 uppercase mb-1">Bedrooms</p>
                        <p className="text-sm sm:text-base font-bold text-slate-800">
                          {selectedProperty.bedrooms}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Bathrooms */}
                  {selectedProperty.bathrooms && (
                    <div className="flex items-start gap-3 p-4 bg-slate-50 rounded-lg border border-slate-200">
                      <div className="p-2 bg-white rounded-lg">
                        <Bath className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-500 uppercase mb-1">Bathrooms</p>
                        <p className="text-sm sm:text-base font-bold text-slate-800">
                          {selectedProperty.bathrooms}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Square Footage */}
                  {selectedProperty.square_footage && (
                    <div className="flex items-start gap-3 p-4 bg-slate-50 rounded-lg border border-slate-200">
                      <div className="p-2 bg-white rounded-lg">
                        <Maximize className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-500 uppercase mb-1">Square Footage</p>
                        <p className="text-sm sm:text-base font-bold text-slate-800">
                          {selectedProperty.square_footage.toLocaleString()} sq ft
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Price */}
                  {selectedProperty.price && (
                    <div className="flex items-start gap-3 p-4 bg-slate-50 rounded-lg border border-slate-200">
                      <div className="p-2 bg-white rounded-lg">
                        <DollarSign className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-500 uppercase mb-1">Price</p>
                        <p className="text-sm sm:text-base font-bold text-slate-800">
                          ${selectedProperty.price.toLocaleString()}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Furnishing */}
                  {(selectedProperty.furnishingType || (selectedProperty.furnishingsBreakdown && selectedProperty.furnishingsBreakdown.length > 0)) && (
                    <div className="flex items-start gap-3 p-4 bg-slate-50 rounded-lg border border-slate-200 sm:col-span-2">
                      <div className="p-2 bg-white rounded-lg">
                        <Home className="w-5 h-5 text-indigo-600" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-500 uppercase mb-1">Furnishing</p>
                        <p className="text-sm sm:text-base font-bold text-slate-800">
                          {selectedProperty.furnishingType || 'Furnished'}
                        </p>
                        {selectedProperty.furnishingsBreakdown && selectedProperty.furnishingsBreakdown.length > 0 && (
                          <p className="text-sm text-slate-600 mt-1">{selectedProperty.furnishingsBreakdown.join(' • ')}</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-wrap gap-3 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6 border-t border-slate-200 bg-slate-50 flex-shrink-0">
              <button
                onClick={() => {
                  setShowPropertyModal(false);
                  if (onNavigateToSettings) {
                    onNavigateToSettings();
                  } else {
                    window.location.hash = 'settings';
                    window.dispatchEvent(new HashChangeEvent('hashchange'));
                  }
                }}
                className="flex-1 min-h-[44px] px-4 py-2.5 sm:py-3 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium transition-colors text-sm sm:text-base flex items-center justify-center gap-2"
              >
                <Settings className="w-4 h-4" />
                Manage Property
              </button>
              <button
                onClick={() => setShowPropertyModal(false)}
                className="min-h-[44px] px-4 py-2.5 sm:py-3 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 font-medium transition-colors text-sm sm:text-base"
              >
                Close
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {/* Send Reminders Modal */}
      {showSendRemindersModal && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="bg-white p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 rounded-none sm:rounded-xl shadow-2xl w-full sm:max-w-md h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-y-auto overscroll-contain animate-in zoom-in-95">
            <h3 className="text-xl font-bold text-slate-800 mb-4">
              {selectedTenantId ? 'Send Legal Notice' : 'Send Reminder Notice'}
            </h3>
            <p className="text-sm text-slate-600 mb-4">
              {selectedTenantId 
                ? `Send a legal notice to ${tenantsMap[selectedTenantId]?.name} regarding their outstanding balance of $${tenantsMap[selectedTenantId]?.balance}.`
                : 'Select a tenant with outstanding rent to send a reminder notice.'}
            </p>
            <div className="space-y-4">
              {!selectedTenantId && (
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">Select Tenant</label>
                  <select 
                    value={selectedTenantId}
                    onChange={(e) => setSelectedTenantId(e.target.value)}
                    className="w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900 focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                  >
                    <option value="">-- Select a tenant --</option>
                    {overdueTenants.map(tenant => (
                      <option key={tenant.id} value={tenant.id}>
                        {tenant.name} - ${tenant.balance} ({formatTenantPropertyLabel(tenant)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedTenantId && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Notice Type</label>
                    <select 
                      value={selectedNoticeType}
                      onChange={(e) => setSelectedNoticeType(e.target.value)}
                      className="w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900 focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                    >
                      <option value="Notice of Late Rent">Late Fee Reminder (Friendly)</option>
                      <option value="3-Day Notice to Vacate">3-Day Notice to Vacate (Texas)</option>
                      <option value="30-Day Lease Termination">30-Day Lease Termination</option>
                      <option value="Lease Violation Notice">Lease Violation Notice</option>
                    </select>
                  </div>
                  
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                    <p className="text-xs text-blue-800">
                      <strong>Auto-populated details:</strong> The notice will automatically include {tenantsMap[selectedTenantId]?.name}'s property unit, balance amount of <strong className="text-rose-600">${tenantsMap[selectedTenantId]?.balance}</strong>, and other relevant information.
                    </p>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap gap-3 mt-6">
              <button 
                onClick={() => { 
                  setShowSendRemindersModal(false); 
                  setSelectedTenantId(''); 
                  setSelectedNoticeType('Notice of Late Rent'); 
                }}
                className="flex-1 min-h-[44px] px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                disabled={isSendingNotice}
              >
                Cancel
              </button>
              <button 
                onClick={handleSendNotice}
                disabled={isSendingNotice || !selectedTenantId}
                className="flex-1 min-h-[44px] px-4 py-2 bg-rose-600 text-white rounded-lg hover:bg-rose-700 font-medium disabled:bg-slate-400 disabled:cursor-not-allowed"
              >
                {isSendingNotice ? 'Sending...' : 'Send Notice'}
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {/* Alert Modal */}
      <Modal
        isOpen={modalState.isOpen}
        onClose={() => setModalState({ ...modalState, isOpen: false })}
        title={modalState.title}
        message={modalState.message}
        type={modalState.type}
      />
    </div>
  );
};

export default DashboardView;