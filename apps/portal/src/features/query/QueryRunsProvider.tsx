import {useMemo, useRef, useState, type ReactNode} from 'react';
import {useToast} from '../../components/toastContext';
import {useIsMobile} from '../../lib/useBreakpoint';
import {MobileSurfaceContext, QueryRunsContext} from './queryRunsContext';
import type {MobileHomeTab, MobileQueryView, MobileRun} from './query.types';
import {useQueryHistoryWriters} from './useQueryHistory';
import {useQueryRunsEngine} from './useQueryRunsEngine';

/**
 * Holds the Query workspace's runs at the signed-in shell, so they outlive the Query page.
 *
 * The page unmounts on every nav-tab click; held there, a run's results were gone on the way
 * back and an in-flight batch lost its poller, so it never advanced and its history never
 * settled. Here the pollers keep running while the user is elsewhere. The mobile surface's state
 * sits beside the runs, since it identifies its own run by a token. Nothing is persisted, and
 * nothing is fetched until the workspace starts a run.
 *
 * @example
 * <QueryRunsProvider username={username}>
 *   <Outlet />
 * </QueryRunsProvider>
 */
export function QueryRunsProvider({username, children}: {username: string; children: ReactNode}) {
  const toast = useToast();
  const {appendEntry, updateEntry} = useQueryHistoryWriters(username || null);
  const {
    pollers,
    runs,
    statuses,
    runErrors,
    dismissed,
    submitBatch,
    handleStop,
    dropRunState,
    dismissError,
    selectResultTab,
    closeResultTab
  } = useQueryRunsEngine({username, appendEntry, updateEntry, toast});
  // A fresh object here would render every reader of the runs whenever the shell renders, run or
  // no run; the engine's functions are stable, so this changes only with a run's state.
  const engine = useMemo(
    () => ({
      runs,
      statuses,
      runErrors,
      dismissed,
      submitBatch,
      handleStop,
      dropRunState,
      dismissError,
      selectResultTab,
      closeResultTab
    }),
    [
      runs,
      statuses,
      runErrors,
      dismissed,
      submitBatch,
      handleStop,
      dropRunState,
      dismissError,
      selectResultTab,
      closeResultTab
    ]
  );
  const [view, setView] = useState<MobileQueryView>({kind: 'home'});
  const [homeTab, setHomeTab] = useState<MobileHomeTab>('saved');
  const [run, setRun] = useState<MobileRun | null>(null);
  const tokenRef = useRef(0);

  // Crossing up out of mobile hands the tab back to the editor, so the surface's run must not
  // survive to be matched against a later desktop run. Held here, beside the state it resets, so
  // a crossing made while the Query page is not mounted still resets it.
  const isMobile = useIsMobile();
  const [prevIsMobile, setPrevIsMobile] = useState(isMobile);
  if (isMobile !== prevIsMobile) {
    setPrevIsMobile(isMobile);
    if (!isMobile) {
      setRun(null);
      setView({kind: 'home'});
    }
  }

  const mobileSurface = useMemo(
    () => ({view, setView, homeTab, setHomeTab, run, setRun, tokenRef}),
    [view, homeTab, run]
  );

  return (
    <QueryRunsContext.Provider value={engine}>
      <MobileSurfaceContext.Provider value={mobileSurface}>
        {pollers}
        {children}
      </MobileSurfaceContext.Provider>
    </QueryRunsContext.Provider>
  );
}
