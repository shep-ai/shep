import { describe, it, expect } from 'vitest';
import {
  DEFAULT_GROUPS_CLAIM,
  isAdmittedByGroup,
  readClaim,
} from '@/domain/shared/sso-group-admission.js';

describe('readClaim', () => {
  it('reads a top-level claim', () => {
    expect(readClaim({ groups: ['a'] }, 'groups')).toEqual(['a']);
  });

  it('follows a dot path into nested objects', () => {
    expect(readClaim({ realm_access: { roles: ['shep'] } }, 'realm_access.roles')).toEqual([
      'shep',
    ]);
  });

  it('returns undefined for a missing segment or a non-object on the way', () => {
    expect(readClaim({ realm_access: 'x' }, 'realm_access.roles')).toBeUndefined();
    expect(readClaim({}, 'realm_access.roles')).toBeUndefined();
  });

  it('prefers a literal key containing dots (some providers use URL claim names)', () => {
    expect(
      readClaim({ 'https://example.com/groups': ['g'] }, 'https://example.com/groups')
    ).toEqual(['g']);
  });
});

describe('isAdmittedByGroup', () => {
  it('admits without reading any claims when no group is required', () => {
    expect(isAdmittedByGroup([], DEFAULT_GROUPS_CLAIM, null)).toBe(true);
  });

  it('admits when an array claim contains the group', () => {
    expect(isAdmittedByGroup([{ groups: ['dev', 'shep-admins'] }], 'groups', 'shep-admins')).toBe(
      true
    );
  });

  it('admits when a string claim equals the group', () => {
    expect(isAdmittedByGroup([{ groups: 'shep-admins' }], 'groups', 'shep-admins')).toBe(true);
  });

  it('matches exactly and case-sensitively', () => {
    expect(isAdmittedByGroup([{ groups: ['Shep-Admins'] }], 'groups', 'shep-admins')).toBe(false);
    expect(isAdmittedByGroup([{ groups: ['shep-admins-x'] }], 'groups', 'shep-admins')).toBe(false);
  });

  it('ignores non-string members', () => {
    expect(isAdmittedByGroup([{ groups: [1, null, { n: 'g' }] }], 'groups', 'g')).toBe(false);
  });

  it('falls through to the next source only when the claim is absent', () => {
    expect(isAdmittedByGroup([{}, { groups: ['g'] }], 'groups', 'g')).toBe(true);
    // Present in the ID token but without the group: userinfo is not consulted.
    expect(isAdmittedByGroup([{ groups: ['other'] }, { groups: ['g'] }], 'groups', 'g')).toBe(
      false
    );
  });

  it('denies when no source has the claim', () => {
    expect(isAdmittedByGroup([{}, null], 'groups', 'g')).toBe(false);
  });
});
