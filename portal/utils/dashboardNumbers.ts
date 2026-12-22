import type { Payment, Property, Tenant } from '../types';
import { getPropertyGroupKeyFromProperty, propertiesForPortfolioDisplay } from './propertyGrouping';
import { isRentCollectionResident } from './tenantStatus';

/** What was really received: the amount staff confirmed, or the invoice amount if none was entered. */
export function collectedAmount(p: Payment): number {
  return Number(p.confirmedAmount ?? p.amount) || 0;
}

/** Local "YYYY-MM" for a date, `offset` months away. */
export function monthKey(today: Date = new Date(), offset = 0): string {
  const d = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Money received in a month. Security deposits are held for the tenant, so they are not revenue. */
export function revenueForMonth(payments: Payment[], key: string): number {
  return payments
    .filter((p) => p.status === 'Paid' && p.type !== 'Deposit' && (p.date || '').startsWith(key))
    .reduce((sum, p) => sum + collectedAmount(p), 0);
}

/** Whole-percent change from last month, or null when there is nothing to compare with. */
export function percentChange(current: number, previous: number): number | null {
  if (!(previous > 0)) return null;
  return Math.round(((current - previous) / previous) * 100);
}

const streetNumber = (text: string): string | null => text.match(/^\s*(\d+)\b/)?.[1] ?? null;

function livesAt(tenant: Tenant, property: Property, properties: Property[]): boolean {
  // The list endpoint includes the linked property's id alongside the typed fields.
  const linkedId = (tenant as unknown as { property?: number | string | null }).property;
  if (linkedId != null && linkedId !== '') return String(linkedId) === String(property.id);

  const unit = (tenant.propertyUnit || '').toLowerCase().trim();
  if (!unit) return false;
  const name = (property.name || '').toLowerCase().trim();
  const addr = (property.address || '').toLowerCase().trim();
  const street = addr.split(',')[0].trim();

  // "6707 Sherman St — Unit 1" must not count for Unit 1 of another building.
  const tenantNo = streetNumber(unit);
  const propertyNo = streetNumber(addr);
  if (tenantNo && propertyNo && tenantNo !== propertyNo) return false;

  if (name && (unit === name || unit.includes(name))) return true;
  const longName = name.replace(/\bave\b/g, 'avenue');
  if (longName !== name && unit.includes(longName)) return true;

  const label = name.match(/\bunit\s*([a-z0-9]+)\b/i)?.[1];
  if (label && new RegExp(`\\bunit\\s*${label}\\b`, 'i').test(unit)) return true;

  // A shared street address only identifies a door when no other record uses it.
  const shared = properties.some(
    (p) => p.id !== property.id && (p.address || '').toLowerCase().trim() === addr,
  );
  if (doorCount(property) > 1 || !shared) {
    return Boolean((addr && unit.includes(addr)) || (street && unit.includes(street)));
  }
  return false;
}

export function doorCount(property: Property): number {
  return Math.max(Number(property.units) || 0, 1);
}

export function occupiedDoors(property: Property, tenants: Tenant[], properties: Property[]): number {
  const doors = doorCount(property);
  const residents = tenants.filter(
    (t) => isRentCollectionResident(t.status) && livesAt(t, property, properties),
  ).length;
  // Staff can mark a single home occupied without a tenant on file.
  if (doors === 1) return residents > 0 || property.status === 'occupied' ? 1 : 0;
  return Math.min(doors, residents);
}

export interface Occupancy {
  occupied: number;
  doors: number;
  /** null when there are no properties to measure. */
  percent: number | null;
}

/** Occupied homes out of all homes, skipping building roll-up rows that repeat their units. */
export function portfolioOccupancy(properties: Property[], tenants: Tenant[]): Occupancy {
  const listed = propertiesForPortfolioDisplay(properties);
  // A house with no unit rows of its own is the home, not a roll-up of others.
  const covered = new Set(listed.map(getPropertyGroupKeyFromProperty));
  const homes = [...listed, ...properties.filter((p) => !covered.has(getPropertyGroupKeyFromProperty(p)))];
  const doors = homes.reduce((n, p) => n + doorCount(p), 0);
  const occupied = homes.reduce((n, p) => n + occupiedDoors(p, tenants, properties), 0);
  return { occupied, doors, percent: doors ? Math.round((occupied / doors) * 100) : null };
}

export function occupancyLabel(percent: number | null): string {
  if (percent === null) return 'No data';
  if (percent >= 95) return 'Full';
  if (percent >= 80) return 'Healthy';
  return 'Vacancies';
}
