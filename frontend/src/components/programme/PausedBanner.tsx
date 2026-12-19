import { useContractRead, type useProgramme } from '../../hooks';
import { Notice } from '../ui';
import './PausedBanner.css';

/**
 * Shown on every screen for a paused programme, not just the creator's.
 *
 * A recipient or reviewer hitting `Error::Paused` should learn the programme
 * is paused, not that their action mysteriously failed — this banner is what
 * lets them find that out before they even try.
 */
export function PausedBanner({
  client,
  programmeId,
  version = 0,
}: {
  client: ReturnType<typeof useProgramme>['client'];
  programmeId: string;
  /** Change it to re-read, e.g. after the creator pauses or resumes. */
  version?: number;
}) {
  const paused = useContractRead(() => client.is_paused(), [client, version], {
    contract: 'program',
    cacheKey: `${programmeId}:is_paused:${version}`,
  });

  if (!paused.data) return null;

  return (
    <Notice tone="warn" role="status" className="paused-banner">
      <h3 className="paused-banner__title">This programme is paused</h3>
      <p>
        The creator has temporarily halted contributions, applications, reviews, awards, and
        releases. The clock keeps running: deadlines do not move.{' '}
        <strong>Refunds remain available</strong> — pausing never blocks a donor from reclaiming
        their money.
      </p>
    </Notice>
  );
}
