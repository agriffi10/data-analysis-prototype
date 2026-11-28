import {useCallback, useMemo} from 'react';
import {hiddenHelpIds, useFeature} from '../feature-flags';
import type {FeatureFlagKey} from '../feature-flags';
import type {HelpSection} from './help.types';

/**
 * The authored sections with everything the flags hide removed.
 *
 * Sections AND the guides inside them, not sections alone: the two data-quality guides live
 * inside the Files section, so a section-level filter would leave them listed with Data
 * Quality off. The guide→flag mapping is read from the registry (`hiddenHelpIds`) and lives
 * nowhere else — `helpContent.ts` knows nothing about flags.
 *
 * Pure, and handed the sections rather than importing them, so the panel and the full page
 * cannot drift into filtering differently, and so the header can ask what is visible without
 * loading the guides. Callers inside a component want {@link useVisibleHelpSections}.
 *
 * @param sections - The authored sections, `HELP_SECTIONS` once loaded.
 * @param isEnabled - Answers whether one flag is on.
 * @returns The sections a user with those flags may see, in authored order.
 *
 * @example
 * const sections = visibleHelpSections(HELP_SECTIONS, (key) => flags[key]);
 */
export function visibleHelpSections(
  sections: readonly HelpSection[],
  isEnabled: (key: FeatureFlagKey) => boolean
): HelpSection[] {
  const hidden = hiddenHelpIds(isEnabled);
  return sections
    .filter((section) => !hidden.has(section.id))
    .map((section) => ({
      ...section,
      guides: section.guides.filter((guide) => !hidden.has(guide.id))
    }));
}

/**
 * Whether a help section or guide id is visible under the live flags, without the guides.
 *
 * The header's question — does this route's section survive the flags — needs only the ids
 * the flags hide, so it is answered here, from the same registry {@link visibleHelpSections}
 * filters by, rather than by loading every guide on every page to filter them.
 *
 * Eight single-question `useFeature` calls rather than the whole-set hook, which is for the few
 * places that cannot ask one question. They share one cached answer, so the extra calls cost
 * nothing.
 *
 * @returns A predicate over ids; referentially stable while the flags are.
 *
 * @example
 * const isVisible = useHelpIdVisible();
 * if (isVisible('data-explorer')) offerPanel();
 */
export function useHelpIdVisible(): (id: string) => boolean {
  const isEnabled = useHelpFlags();
  const hidden = useMemo(() => hiddenHelpIds(isEnabled), [isEnabled]);
  return useCallback((id: string) => !hidden.has(id), [hidden]);
}

/**
 * {@link visibleHelpSections} against the live flags — the one filter both the Help page and
 * the contextual panel read.
 *
 * @param sections - The authored sections; the page imports them, the panel loads them.
 * @returns The sections this user may see; referentially stable while the flags and the
 *   sections are.
 *
 * @example
 * const sections = useVisibleHelpSections(HELP_SECTIONS);
 */
export function useVisibleHelpSections(sections: readonly HelpSection[]): HelpSection[] {
  const isEnabled = useHelpFlags();
  return useMemo(() => visibleHelpSections(sections, isEnabled), [sections, isEnabled]);
}

/**
 * The live flags as one predicate, stable while they are.
 *
 * @returns Answers whether one flag is on.
 */
function useHelpFlags(): (key: FeatureFlagKey) => boolean {
  const files = useFeature('files');
  const query = useFeature('query');
  const sharedWorkspaces = useFeature('sharedWorkspaces');
  const dataQuality = useFeature('dataQuality');
  const dataExplorer = useFeature('dataExplorer');
  const asyncFileOperations = useFeature('asyncFileOperations');
  const resultsConversion = useFeature('resultsConversion');
  const archive = useFeature('archive');

  return useCallback(
    (key: FeatureFlagKey) =>
      // The map stays TOTAL over `FeatureFlagKey`: a partial one type-errors here rather than
      // silently answering `undefined` — falsy, so every guide — the day a new flag's first
      // guide row is registered.
      ({
        files,
        query,
        sharedWorkspaces,
        dataQuality,
        dataExplorer,
        asyncFileOperations,
        resultsConversion,
        archive
      })[key],
    [files, query, sharedWorkspaces, dataQuality, dataExplorer, asyncFileOperations, resultsConversion, archive]
  );
}
