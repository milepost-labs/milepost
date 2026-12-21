import type { DeadlineItem } from './ics';

/**
 * The award card's calendar entry: the programme's release deadline, while
 * the award still has tranches to release. Empty otherwise, so the button
 * stays hidden.
 */
export function releaseDeadlineItems(
  programmeId: string,
  releaseDeadline: bigint | number | null | undefined,
  tranchesLeft: number,
): DeadlineItem[] {
  if (releaseDeadline === null || releaseDeadline === undefined || tranchesLeft <= 0) return [];
  return [{ key: `release-deadline-${programmeId}`, label: 'Release deadline', unixSeconds: releaseDeadline }];
}
