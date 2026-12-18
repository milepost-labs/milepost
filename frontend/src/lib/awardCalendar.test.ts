import { describe, expect, it } from 'vitest';
import { releaseDeadlineItems } from './awardCalendar';
import { generateIcs } from './ics';

describe('releaseDeadlineItems', () => {
  it('puts the release deadline timestamp in the .ics', () => {
    // 2026-01-01T01:00:00Z
    const items = releaseDeadlineItems('CPROG', 1767229200n, 2);
    const ics = generateIcs('Clinic stipends', 'https://example.org/programme/CPROG', items, new Date(0));
    expect(ics).toContain('DTSTART:20260101T010000Z');
    expect(ics).toContain('Release deadline: Clinic stipends');
  });

  it('is empty once nothing is left to release', () => {
    expect(releaseDeadlineItems('CPROG', 1767229200n, 0)).toEqual([]);
  });

  it('is empty until the deadline is read', () => {
    expect(releaseDeadlineItems('CPROG', null, 3)).toEqual([]);
  });
});
