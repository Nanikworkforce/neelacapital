import { describe, expect, it } from 'vitest';
import type { Property } from '../types';
import {
  LISTINGS_DISPLAY_ORDER, areasFor, getPropertyGroupKeyFromProperty as group, propertiesForPortfolioDisplay as shown,
} from './propertyGrouping';

let n = 0;
const home = (name: string, address: string, extra = {}) =>
  ({ id: String(++n), name, address, city: 'Houston', state: 'TX', units: 1, ...extra }) as unknown as Property;

describe('homes on any street', () => {
  it('shows a new house and lists its area after the known ones', () => {
    const house = home('Main Street House', '123 Main Street');
    expect(shown([house])).toEqual([house]);
    expect(areasFor([house], LISTINGS_DISPLAY_ORDER)).toEqual([...LISTINGS_DISPLAY_ORDER, 'Main Street House']);
  });

  it('keeps "Unit 1" on different streets apart, and units of one building together', () => {
    expect(group(home('Unit 1', '123 Main St, Houston'))).toBe('123 Main St');
    expect(group(home('Unit 2', '123 Main St #2'))).toBe('123 Main St');
    expect(group(home('Unit 1', '9 Oak Rd'))).toBe('9 Oak Rd');
  });

  it('hides a whole-building entry only when its units are listed', () => {
    const building = home('123 Main St', '123 Main St', { units: 2 });
    const unit = home('Unit 1', '123 Main St');
    expect(shown([building])).toEqual([building]);
    expect(shown([building, unit])).toEqual([unit]);
  });

  it('does not mistake other avenues for Avenue H, F or Q', () => {
    expect(group(home('Park Avenue', '5 Park Avenue'))).toBe('Park Avenue');
    expect(group(home('Unit 1', '8 Oak Ave Houston'))).toBe('8 Oak Ave Houston');
    expect(group(home('Unit 1', '7425 Ave H'))).toBe('Avenue H');
  });
});
