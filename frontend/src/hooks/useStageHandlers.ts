import { useCallback } from 'react';
import type { JourneyStage } from '../api/types';
import type { StageHandlers } from '../components/journey/StageRow';
import * as actions from '../lib/journeyActions';
import { useDevTools } from '../store/devTools';
import { NEEDS_INTERNET } from '../components/journey/OfflineLabel';

interface Options {
  tripId: string;
  toast: (text: string, error?: boolean) => void;
  openAlternative: (stage: JourneyStage, intro?: string) => void;
  confirmRemove: (stage: JourneyStage, run: () => void) => void;
  offline?: boolean;
}

export function useStageHandlers({ tripId, toast, openAlternative, confirmRemove, offline = false }: Options) {
  const simulate = useDevTools((s) => s.simulateDelay);

  const report = useCallback(
    (res: actions.ActionResult) => {
      if (!res.ok) toast(res.message, true);
      else if (res.message) toast(res.message);
      return res.ok;
    },
    [toast],
  );

  const needsNet = useCallback(() => toast(NEEDS_INTERNET, true), [toast]);

  const offlineHandlers = useCallback(
    (): StageHandlers => ({
      onFindAlternative: needsNet,
      onRemove: needsNet,
      onRemoveExtra: needsNet,
      onBoard: needsNet,
      onTookOther: needsNet,
      onArrived: needsNet,
      onBook: async () => {
        needsNet();
        return { ok: false };
      },
      onSaveRef: async () => {
        needsNet();
        return false;
      },
    }),
    [needsNet],
  );

  const onlineHandlers = useCallback(
    (stage: JourneyStage): StageHandlers => ({
      onFindAlternative: () => openAlternative(stage),
      onRemove: () =>
        confirmRemove(stage, () =>
          void actions.removeStage(tripId, stage).then((res) => {
            if (res.ok) toast(stage.kind === 'commute' ? 'Got it. Tavira is updating your journey…' : `Removing ${stage.title}… Tavira is re-planning around it.`);
            else if (!res.inline) toast(res.message, true);
          }),
        ),
      onRemoveExtra: (extraId) => void actions.removeExtra(tripId, stage.id, extraId).then(report),
      onBoard: () =>
        void actions.setStatus(tripId, stage.id, 'on_board').then((res) => report(res) && toast('Marked on board. Your circle can see it.')),
      onTookOther: () =>
        void actions.setStatus(tripId, stage.id, 'took_other').then((res) => {
          if (report(res)) openAlternative(stage, 'You took another way. Tavira can re-plan from here so you still make your next event.');
        }),
      onArrived: () => void actions.setStatus(tripId, stage.id, 'done').then(report),
      onBook: async () => {
        const res = await actions.book(tripId, stage.id);
        report(res);
        return res;
      },
      onSaveRef: async (ref) => report(await actions.addReference(tripId, stage.id, ref)),
      onSimulateDelay: simulate ? (minutes) => void actions.simulateDelay(tripId, stage.id, minutes).then(report) : undefined,
    }),
    [tripId, toast, openAlternative, confirmRemove, report, simulate],
  );

  return offline ? offlineHandlers : onlineHandlers;
}
