import React, { useState, useEffect, useMemo } from 'react';
import { Listing, Property } from '../types';
import { api } from '../services/api';
import {
  MapPin, BedDouble, Bath, Maximize, Building2, Loader2, Clock, Minus, Plus, X, ArrowLeft
} from 'lucide-react';
import { FloatingPillSwitch } from './FloatingPillSwitch';
import ViewportPortal from './ViewportPortal';
import { RequestTourModal } from './RequestTourModal';
import {
  LISTINGS_DISPLAY_ORDER,
  getPropertyGroupKeyFromProperty,
  propertiesForPortfolioDisplay,
  sortPropertiesForPortfolioDisplay,
} from '../utils/propertyGrouping';
import { assetUrl } from '../utils/basePath';
import { formatUsd, standardDeposit, utilitiesMode } from '../utils/rentPricing';
import { wakeApi } from '../utils/wakeApi';

const QUICK_LOCATIONS = ['Downtown Houston', 'Houston Airport', 'Galleria', 'University of Houston'];

const LISTING_AREAS = LISTINGS_DISPLAY_ORDER;

interface ListingsProps {
  setView: (view: string) => void;
  setLoginType: (type: 'admin' | 'tenant' | null) => void;
  handleApply: (listing: Listing) => void;
  propertyToListing: (property: Property) => Listing;
  onExploreShortStay?: () => void;
}

const ListingCard: React.FC<{
  listing: Listing;
  handleApply: (listing: Listing) => void;
  onRequestTour: (listing: Listing) => void;
  onViewDetails: (listing: Listing) => void;
  distanceKm?: number;
  driveMin?: number;
}> = ({ listing, handleApply, onRequestTour, onViewDetails, distanceKm, driveMin }) => {
  const isOccupied = listing.status === 'occupied';
  const isComingSoon = listing.status === 'coming_soon';
  const isUnavailable = isOccupied || isComingSoon;
  const furnishingLabel = listing.furnishingType || (listing.furnishingsBreakdown && listing.furnishingsBreakdown.length > 0 ? 'Furnished' : null) || 'Unfurnished';
  const [imageFailed, setImageFailed] = React.useState(false);
  React.useEffect(() => { setImageFailed(false); }, [listing.image]);
  return (
  <div className="bg-white rounded-2xl shadow-lg shadow-slate-500/10 border-2 border-slate-200/60 overflow-hidden hover:shadow-2xl hover:shadow-indigo-500/20 transition-all duration-300 flex flex-col transform hover:-translate-y-1 group">
    <div className="relative h-64 group/image overflow-hidden">
      {listing.image && !imageFailed ? (
      <img src={listing.image} alt={listing.title} onError={() => setImageFailed(true)} className="w-full h-full object-cover transition-transform duration-700 group-hover/image:scale-110" />
      ) : (
        <div className="w-full h-full bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center">
          <Building2 className="w-20 h-20 text-slate-400" />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
      <div className="absolute top-5 right-5 bg-white/95 backdrop-blur-md px-4 py-2 rounded-2xl text-base font-bold text-indigo-600 shadow-xl shadow-indigo-500/20 border-2 border-indigo-100">
        ${listing.price}/mo
      </div>
    </div>
    <div className="p-4 sm:p-5 md:p-7 flex-1 flex flex-col bg-white">
      <h3 className="text-xl sm:text-2xl font-bold text-slate-900 mb-3 tracking-tight">{listing.title}</h3>
      <div className="flex items-start text-slate-600 mb-3 text-sm font-medium">
        <MapPin className="w-5 h-5 mr-2 mt-0.5 flex-shrink-0 text-indigo-500" />
        <span className="leading-relaxed">{listing.address}</span>
      </div>
      {(distanceKm != null || driveMin != null) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3 text-sm text-slate-600">
          {distanceKm != null && <span className="font-medium">📍 {distanceKm.toFixed(1)} km away</span>}
          {driveMin != null && <span className="font-medium">🚗 {driveMin} min drive</span>}
        </div>
      )}
      <div className="grid grid-cols-3 gap-2 mb-4 text-xs sm:text-sm text-slate-600 font-semibold bg-slate-50 rounded-xl p-3 sm:p-4">
        <div className="flex min-w-0 items-center gap-1.5"><BedDouble className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-indigo-500"/> <span className="truncate">{listing.beds} Beds</span></div>
        <div className="flex min-w-0 items-center gap-1.5"><Bath className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-indigo-500"/> <span className="truncate">{listing.baths} Baths</span></div>
        <div className="flex min-w-0 items-center gap-1.5"><Maximize className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-indigo-500"/> <span className="truncate">{listing.sqft} sqft</span></div>
      </div>

      <div className="mb-4 text-sm text-slate-700 space-y-1">
        {utilitiesMode(listing) === 'optional' && (
          <p>
            <span className="font-semibold">{formatUsd(listing.price)}/mo</span> without utilities ·{' '}
            <span className="font-semibold">{formatUsd(Number(listing.priceWithUtilities))}/mo</span> with utilities
          </p>
        )}
        {utilitiesMode(listing) === 'included' && (
          <p className="text-emerald-700 font-semibold">All bills included</p>
        )}
        <p>Deposit: <span className="font-semibold">{formatUsd(standardDeposit(listing))}</span></p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 mb-4 text-sm">
        <span className="text-slate-600 font-medium capitalize">{furnishingLabel.replace(/-/g, ' ')}</span>
        {listing.furnishingsBreakdown?.some((item) => /bills included|utilities included/i.test(item)) && (
          <span className="text-emerald-700 font-semibold">Bills included</span>
        )}
        {listing.furnishingsBreakdown?.some((item) => /you pay bills|tenant pays/i.test(item)) && (
          <span className="text-slate-600 font-semibold">You pay bills</span>
        )}
        <button
          type="button"
          onClick={() => onViewDetails(listing)}
          className="text-indigo-600 font-semibold hover:text-indigo-700 hover:underline focus:outline-none focus:ring-0"
        >
          View more details
        </button>
      </div>

      <div className="mt-auto pt-5 border-t-2 border-slate-100 space-y-2.5">
        {isUnavailable && (
          <p className={`text-xs font-semibold mb-1 text-right tracking-wide ${isComingSoon ? 'text-amber-600' : 'text-rose-600'}`}>
            {isComingSoon ? 'Coming Soon' : 'Occupied'}
          </p>
        )}
        <button 
          onClick={() => !isUnavailable && handleApply(listing)}
          disabled={isUnavailable}
          className={`w-full py-3.5 font-bold rounded-xl transition-all duration-300 flex justify-center items-center gap-2 focus:outline-none focus:ring-4 focus:ring-indigo-500/30 ${
            isUnavailable
              ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
              : 'bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 text-white hover:shadow-xl hover:shadow-indigo-500/30 transform hover:-translate-y-0.5'
          }`}
          aria-label={isUnavailable ? `${listing.title} is ${isComingSoon ? 'coming soon' : 'occupied'}` : `Apply for ${listing.title}`}
        >
          <span>{isUnavailable ? 'Unavailable' : 'Apply Now'}</span>
          {!isUnavailable && <span className="opacity-0 group-hover:opacity-100 transition-opacity duration-300">→</span>}
        </button>
        {!isUnavailable && (
          <button
            type="button"
            onClick={() => onRequestTour(listing)}
            className="w-full py-3 font-semibold rounded-xl border-2 border-indigo-200 text-indigo-700 hover:bg-indigo-50 transition-colors focus:outline-none focus:ring-4 focus:ring-indigo-500/20"
            aria-label={`Request a tour of ${listing.title}`}
          >
            Request a tour
          </button>
        )}
      </div>
    </div>
  </div>
  );
};

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1 * Math.PI/180) * Math.cos(lat2 * Math.PI/180) * Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

export const Listings: React.FC<ListingsProps> = ({ setView, setLoginType, handleApply, propertyToListing, onExploreShortStay }) => {
  const [properties, setProperties] = useState<Property[]>([]);
  const [loadingProperties, setLoadingProperties] = useState(true);
  const [loadingMessagePhase, setLoadingMessagePhase] = useState<0 | 1>(0);
  const [detailsListing, setDetailsListing] = useState<Listing | null>(null);
  const [tourListing, setTourListing] = useState<Listing | null>(null);

  const [filterBeds, setFilterBeds] = useState(0);
  const [filterBaths, setFilterBaths] = useState(0);
  const [nearLocation, setNearLocation] = useState('');
  const [filterArea, setFilterArea] = useState('');

  const [appliedBeds, setAppliedBeds] = useState<number | null>(null);
  const [appliedBaths, setAppliedBaths] = useState<number | null>(null);
  const [appliedNear, setAppliedNear] = useState('');
  const [appliedArea, setAppliedArea] = useState('');
  const [locationCoords, setLocationCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [distanceMap, setDistanceMap] = useState<Record<string, { distanceKm: number; driveMin: number }>>({});
  const [geocoding, setGeocoding] = useState(false);
  const [distanceUnavailable, setDistanceUnavailable] = useState(false);

  useEffect(() => {
    const fetchProperties = async () => {
      try {
        setLoadingProperties(true);
        setLoadingMessagePhase(0);
        void wakeApi();
        const propertiesData = await api.getProperties();
        setProperties(propertiesData);
      } catch (error) {
        console.error("Error fetching properties:", error);
        setProperties([]);
      } finally {
        setLoadingProperties(false);
      }
    };

    fetchProperties();
  }, []);

  useEffect(() => {
    if (!loadingProperties) {
      setLoadingMessagePhase(0);
      return;
    }
    const timer = window.setTimeout(() => setLoadingMessagePhase(1), 10_000);
    return () => window.clearTimeout(timer);
  }, [loadingProperties]);

  const applyFilters = async () => {
    setAppliedBeds(filterBeds > 0 ? filterBeds : null);
    setAppliedBaths(filterBaths > 0 ? filterBaths : null);
    setAppliedNear(nearLocation.trim() || '');
    setAppliedArea(filterArea.trim() || '');

    if (nearLocation.trim()) {
      setGeocoding(true);
      setDistanceMap({});
      setDistanceUnavailable(false);
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        const placeRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(nearLocation.trim())}&limit=1`,
          { headers: { 'Accept-Language': 'en' }, signal: controller.signal }
        );
        clearTimeout(timeoutId);
        const placeData = await placeRes.json();
        if (placeData?.[0]) {
          const lat = parseFloat(placeData[0].lat);
          const lon = parseFloat(placeData[0].lon);
          setLocationCoords({ lat, lng: lon });
          const map: Record<string, { distanceKm: number; driveMin: number }> = {};
          for (const p of properties) {
            const addr = [p.address, p.city, p.state].filter(Boolean).join(', ');
            await new Promise(r => setTimeout(r, 250));
            try {
              const c2 = new AbortController();
              const t2 = setTimeout(() => c2.abort(), 6000);
              const res = await fetch(
                `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(addr)}&limit=1`,
                { headers: { 'Accept-Language': 'en' }, signal: c2.signal }
              );
              clearTimeout(t2);
              const data = await res.json();
              if (data?.[0]) {
                const plat = parseFloat(data[0].lat);
                const plon = parseFloat(data[0].lon);
                const km = haversineKm(lat, lon, plat, plon);
                const driveMin = Math.round((km / 30) * 60);
                map[String(p.id)] = { distanceKm: km, driveMin };
              }
            } catch {
              // per-property failure: skip this property; rest of filters still work
            }
          }
          setDistanceMap(map);
          if (Object.keys(map).length === 0) setDistanceUnavailable(true);
        } else {
          setLocationCoords(null);
          setDistanceUnavailable(true);
        }
      } catch {
        setLocationCoords(null);
        setDistanceUnavailable(true);
      } finally {
        setGeocoding(false);
      }
    } else {
      setLocationCoords(null);
      setDistanceMap({});
      setDistanceUnavailable(false);
    }
  };

  const clearFilters = () => {
    setFilterBeds(0);
    setFilterBaths(0);
    setNearLocation('');
    setFilterArea('');
    setAppliedBeds(null);
    setAppliedBaths(null);
    setAppliedNear('');
    setAppliedArea('');
    setLocationCoords(null);
    setDistanceMap({});
    setDistanceUnavailable(false);
  };

  const removeFilter = (which: 'beds' | 'baths' | 'near' | 'area') => {
    if (which === 'beds') { setAppliedBeds(null); setFilterBeds(0); }
    if (which === 'baths') { setAppliedBaths(null); setFilterBaths(0); }
    if (which === 'near') { setAppliedNear(''); setNearLocation(''); setLocationCoords(null); setDistanceMap({}); setDistanceUnavailable(false); }
    if (which === 'area') { setAppliedArea(''); setFilterArea(''); }
  };

  const areaOptions = LISTING_AREAS;

  const filteredListings = useMemo(() => {
    const display = sortPropertiesForPortfolioDisplay(propertiesForPortfolioDisplay(properties));
    let list = display.map(p => ({ property: p, listing: propertyToListing(p) }));
    if (appliedBeds != null) list = list.filter(({ property }) => Math.round(Number(property.bedrooms ?? 2)) === appliedBeds);
    if (appliedBaths != null) list = list.filter(({ property }) => Math.round(Number(property.bathrooms ?? 2)) === appliedBaths);
    if (appliedArea) {
      list = list.filter(({ property }) => getPropertyGroupKeyFromProperty(property) === appliedArea);
    }
    if (appliedNear && Object.keys(distanceMap).length === 0 && !geocoding) {
      const q = appliedNear.toLowerCase();
      list = list.filter(({ property }) =>
        [property.address, property.city, property.state].some(s => s && String(s).toLowerCase().includes(q))
      );
    }
    if (appliedNear && Object.keys(distanceMap).length > 0) {
      list.sort((a, b) => {
        const da = distanceMap[String(a.property.id)]?.distanceKm ?? Infinity;
        const db = distanceMap[String(b.property.id)]?.distanceKm ?? Infinity;
        return da - db;
      });
    }
    return list;
  }, [properties, propertyToListing, appliedBeds, appliedBaths, appliedArea, appliedNear, distanceMap, geocoding]);

  const listingsByArea = useMemo(() => {
    const byArea = new Map<string, typeof filteredListings>();
    for (const item of filteredListings) {
      const area = getPropertyGroupKeyFromProperty(item.property);
      if (!byArea.has(area)) byArea.set(area, []);
      byArea.get(area)!.push(item);
    }
    const order = [...LISTING_AREAS, 'Other'];
    const groups: { areaLabel: string; items: typeof filteredListings }[] = [];
    for (const area of order) {
      if (byArea.has(area)) groups.push({ areaLabel: area, items: byArea.get(area)! });
    }
    return groups;
  }, [filteredListings]);

  return (
    <div className="space-y-0 pb-16">
      {/* Hero Section */}
      <div className="bg-gradient-to-br from-indigo-900 via-blue-900 to-indigo-900 text-white py-12 sm:py-20 md:py-28 px-4 sm:px-6 md:px-12 relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-20 bg-cover bg-center"
          style={{ backgroundImage: `url(${assetUrl('/property-images/the-hideaway.jpg')})` }}
        ></div>
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-900/80 via-blue-900/80 to-indigo-900/80"></div>
        <div className="relative z-10 max-w-7xl mx-auto">
          <div className="max-w-3xl">
              <a
                href="/"
                className="mb-8 inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 py-2 text-sm font-semibold text-white backdrop-blur-sm transition-colors hover:bg-white/20"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Neela Capital
              </a>
              <h1 className="text-3xl sm:text-4xl md:text-6xl font-bold mb-4 sm:mb-6 leading-tight tracking-tight">Find your next home in Texas</h1>
              <p className="text-indigo-100 text-base sm:text-xl mb-8 sm:mb-10 leading-relaxed font-medium">Browse our curated selection of premium rentals with transparent pricing and instant applications.</p>
              
              <div className="flex flex-wrap items-center gap-4">
                 <button onClick={() => setView('check_status')} className="px-8 py-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-bold rounded-xl shadow-2xl shadow-emerald-500/30 transition-all duration-300 flex items-center gap-3 transform hover:-translate-y-1 focus:outline-none focus:ring-4 focus:ring-emerald-500/30">
                    <Clock className="w-5 h-5 shrink-0" /> <span className="sm:hidden">Check Status</span><span className="hidden sm:inline">Check Application Status</span>
                 </button>
              </div>
          </div>
        </div>
      </div>

      <FloatingPillSwitch
        mode="rentals"
        onSelectRentals={() => document.getElementById('listings')?.scrollIntoView({ behavior: 'smooth' })}
        onSelectShortStay={() => onExploreShortStay?.()}
        className="sticky top-4 z-30 -mt-7 mb-2 px-4"
      />

      <div id="listings" className="max-w-7xl mx-auto px-4 sm:px-6 md:px-10 w-full pt-8 sm:pt-10">
          <h2 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-6 sm:mb-10 tracking-tight">Available Properties</h2>

          {/* Filter */}
          <div className="mb-6 p-4 bg-slate-50 rounded-xl border border-slate-200">
            <h3 className="text-sm font-semibold text-slate-700 mb-3 tracking-wide">Filter</h3>
            <div className="flex flex-wrap items-end gap-4">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-500 whitespace-nowrap">Bedrooms</label>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Fewer bedrooms" onClick={() => setFilterBeds(Math.max(0, filterBeds - 1))} className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-white border border-slate-200 hover:bg-slate-100">
                    <Minus className="w-4 h-4 text-slate-600" />
                  </button>
                  <span className="w-8 text-center text-sm font-semibold text-slate-800">{filterBeds}</span>
                  <button type="button" aria-label="More bedrooms" onClick={() => setFilterBeds(filterBeds + 1)} className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-white border border-slate-200 hover:bg-slate-100">
                    <Plus className="w-4 h-4 text-slate-600" />
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-500 whitespace-nowrap">Bathrooms</label>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Fewer bathrooms" onClick={() => setFilterBaths(Math.max(0, filterBaths - 1))} className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-white border border-slate-200 hover:bg-slate-100">
                    <Minus className="w-4 h-4 text-slate-600" />
                  </button>
                  <span className="w-8 text-center text-sm font-semibold text-slate-800">{filterBaths}</span>
                  <button type="button" aria-label="More bathrooms" onClick={() => setFilterBaths(filterBaths + 1)} className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-white border border-slate-200 hover:bg-slate-100">
                    <Plus className="w-4 h-4 text-slate-600" />
                  </button>
                </div>
              </div>
              <div className="w-full sm:min-w-[140px] sm:w-auto">
                <label className="block text-xs font-medium text-slate-500 mb-1">Area</label>
                <select
                  value={filterArea}
                  onChange={e => setFilterArea(e.target.value)}
                  className="w-full min-h-11 px-3 py-2 rounded-lg border border-slate-200 text-base sm:text-sm text-slate-800 bg-white"
                >
                  <option value="">Any area</option>
                  {areaOptions.map(area => (
                    <option key={area} value={area}>{area}</option>
                  ))}
                </select>
              </div>
              <div className="w-full sm:min-w-[160px] sm:w-auto">
                <label className="block text-xs font-medium text-slate-500 mb-1">Near (location)</label>
                <input
                  type="text"
                  value={nearLocation}
                  onChange={e => setNearLocation(e.target.value)}
                  placeholder="e.g. Downtown Houston"
                  className="w-full min-h-11 px-3 py-2 rounded-lg border border-slate-200 text-base sm:text-sm text-slate-800 placeholder-slate-400"
                />
                <p className="text-[10px] text-slate-400 mt-1 mb-0.5">Suggested:</p>
                <div className="flex flex-wrap gap-1">
                  {QUICK_LOCATIONS.map(loc => (
                    <button key={loc} type="button" onClick={() => setNearLocation(loc)} className="min-h-10 text-xs px-3 py-2 rounded-lg bg-white border border-slate-200 hover:bg-indigo-50 hover:border-indigo-200 text-slate-600">
                      {loc}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex w-full sm:w-auto flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:ml-auto">
                <button type="button" onClick={applyFilters} disabled={geocoding} className="min-h-11 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold rounded-lg text-sm">
                  {geocoding ? 'Calculating…' : 'Apply'}
                </button>
                {(appliedBeds != null || appliedBaths != null || appliedNear || appliedArea) && (
                  <button type="button" onClick={clearFilters} className="min-h-11 px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold rounded-lg text-sm">
                    Clear
                  </button>
                )}
                {distanceUnavailable && (
                  <span className="text-xs text-amber-700 font-medium">Distance unavailable</span>
                )}
              </div>
            </div>
          </div>

          {/* Active filter tags */}
          {(appliedBeds != null || appliedBaths != null || appliedNear || appliedArea) && (
            <div className="flex flex-wrap items-center gap-2 mb-6">
              {appliedBeds != null && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-100 text-indigo-800 rounded-lg text-sm font-medium">
                  Bedrooms: {appliedBeds} <button type="button" onClick={() => removeFilter('beds')} aria-label="Remove"><X className="w-4 h-4" /></button>
                </span>
              )}
              {appliedBaths != null && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-100 text-indigo-800 rounded-lg text-sm font-medium">
                  Bathrooms: {appliedBaths} <button type="button" onClick={() => removeFilter('baths')} aria-label="Remove"><X className="w-4 h-4" /></button>
                </span>
              )}
              {appliedArea && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-100 text-indigo-800 rounded-lg text-sm font-medium">
                  Area: {appliedArea} <button type="button" onClick={() => removeFilter('area')} aria-label="Remove"><X className="w-4 h-4" /></button>
                </span>
              )}
              {appliedNear && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-100 text-indigo-800 rounded-lg text-sm font-medium">
                  Near: {appliedNear} <button type="button" onClick={() => removeFilter('near')} aria-label="Remove"><X className="w-4 h-4" /></button>
                </span>
              )}
              {distanceUnavailable && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 text-amber-800 rounded-lg text-sm font-medium">Distance unavailable</span>
              )}
            </div>
          )}

          {loadingProperties ? (
            <div className="text-center py-20">
              <div className="relative mx-auto mb-6">
                <Loader2 className="w-12 h-12 mx-auto animate-spin text-indigo-600" />
              </div>
              <p className="text-slate-600 font-semibold text-lg max-w-md mx-auto px-4">
                {loadingMessagePhase === 0
                  ? 'Please wait while we load the available listings.'
                  : "Almost there! We're getting the property listings ready for you."}
              </p>
            </div>
          ) : properties.length === 0 ? (
            <div className="text-center py-20 bg-slate-50 rounded-3xl border-2 border-slate-200">
              <div className="w-20 h-20 mx-auto mb-6 bg-slate-100 rounded-2xl flex items-center justify-center">
                <Building2 className="w-10 h-10 text-slate-400" />
              </div>
              <h3 className="text-xl font-bold text-slate-800 mb-2">No properties available</h3>
              <p className="text-slate-600 font-medium">Check back soon for new listings</p>
            </div>
          ) : filteredListings.length === 0 ? (
            <div className="text-center py-20 bg-slate-50 rounded-3xl border-2 border-slate-200">
              <div className="w-20 h-20 mx-auto mb-6 bg-slate-100 rounded-2xl flex items-center justify-center">
                <Building2 className="w-10 h-10 text-slate-400" />
              </div>
              <h3 className="text-xl font-bold text-slate-800 mb-2">No listings match your filters</h3>
              <p className="text-slate-600 font-medium">Try changing or clearing filters</p>
              <button type="button" onClick={clearFilters} className="mt-4 px-4 py-2 bg-indigo-600 text-white font-semibold rounded-xl">Clear Filters</button>
            </div>
          ) : (
            <div className="space-y-12">
              {listingsByArea.map(({ areaLabel, items }) => (
                <section key={areaLabel} aria-labelledby={`heading-${areaLabel.replace(/\s+/g, '-')}`}>
                  <h3 id={`heading-${areaLabel.replace(/\s+/g, '-')}`} className="text-2xl font-bold text-slate-800 mb-6 pb-2 border-b border-slate-200">
                    {areaLabel}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                    {items.map(({ property, listing }) => {
                      const dist = distanceMap[String(property.id)];
                      return (
                        <ListingCard
                          key={listing.id}
                          listing={listing}
                          handleApply={handleApply}
                          onRequestTour={setTourListing}
                          onViewDetails={setDetailsListing}
                          distanceKm={dist?.distanceKm}
                          driveMin={dist?.driveMin}
                        />
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
      </div>

      {detailsListing && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/50"
          style={{ position: 'fixed', inset: 0 }}
          onClick={() => setDetailsListing(null)}
        >
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[min(92dvh,90vh)] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex gap-4 p-5">
              <div className="flex-shrink-0 w-24 h-24 rounded-xl overflow-hidden border border-slate-200">
                {detailsListing.image ? (
                  <img src={detailsListing.image} alt={detailsListing.title} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full bg-slate-100 flex items-center justify-center">
                    <Building2 className="w-10 h-10 text-slate-400" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-lg font-bold text-slate-900 truncate">{detailsListing.title}</h3>
                <p className="text-sm text-slate-600 mt-1 capitalize">
                  {detailsListing.furnishingType || (detailsListing.furnishingsBreakdown?.length ? 'Furnished' : 'Unfurnished')}
                </p>
                <p className="text-sm text-slate-700 mt-1">
                  Rent {formatUsd(detailsListing.price)}/mo
                  {utilitiesMode(detailsListing) === 'optional' && ` (${formatUsd(Number(detailsListing.priceWithUtilities))}/mo with utilities)`}
                  {utilitiesMode(detailsListing) === 'included' && ' (all bills included)'}
                </p>
                <p className="text-sm text-slate-700">Deposit {formatUsd(standardDeposit(detailsListing))}</p>
              </div>
            </div>
            {detailsListing.furnishingsBreakdown && detailsListing.furnishingsBreakdown.length > 0 && (
              <div className="px-5 pb-5">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Details</p>
                <ul className="text-sm text-slate-700 space-y-1">
                  {detailsListing.furnishingsBreakdown.map((item, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 flex-shrink-0" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="px-5 pb-5 space-y-2">
              {detailsListing.status !== 'occupied' && detailsListing.status !== 'coming_soon' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const listing = detailsListing;
                      setDetailsListing(null);
                      handleApply(listing);
                    }}
                    className="w-full py-3 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors"
                  >
                    Apply Now
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const listing = detailsListing;
                      setDetailsListing(null);
                      setTourListing(listing);
                    }}
                    className="w-full py-3 text-sm font-semibold text-indigo-700 border-2 border-indigo-200 hover:bg-indigo-50 rounded-xl transition-colors"
                  >
                    Request a tour
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setDetailsListing(null)}
                className="w-full py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 rounded-xl transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {tourListing && (
        <RequestTourModal listing={tourListing} onClose={() => setTourListing(null)} />
      )}
    </div>
  );
};

