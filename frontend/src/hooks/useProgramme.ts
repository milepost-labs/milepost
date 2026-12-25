import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { useSoroban } from '../context/useSoroban';
import { DEMO_PROGRAMME_ID } from '../context/sorobanStore';
import { useProgrammeParam } from './useProgrammeParam';

export function useProgramme() {
  const { programmeId } = useParams<{ programmeId?: string }>();
  const linkedProgramme = useProgrammeParam();
  const { programmeAt } = useSoroban();

  const linkedProgrammeId =
    !programmeId && linkedProgramme.status === 'valid' ? linkedProgramme.programmeId : null;
  const id = programmeId ?? linkedProgrammeId ?? (DEMO_PROGRAMME_ID || null);
  const client = useMemo(() => programmeAt(id ?? ''), [id, programmeAt]);

  return useMemo(
    () => ({
      id,
      client,
      isDefault: !programmeId && linkedProgrammeId === null && DEMO_PROGRAMME_ID !== '',
      linkedProgramme,
    }),
    [id, client, programmeId, linkedProgrammeId, linkedProgramme],
  );
}
