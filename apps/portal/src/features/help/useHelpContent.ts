import {useQuery} from '@tanstack/react-query';
import {unwrap} from '../../lib/serviceResult';
import {loadHelpSections} from './help.service';

/** The one cache entry the guides live in, for the rest of the session once loaded. */
const HELP_CONTENT_KEY = ['help', 'content'] as const;

/**
 * The authored guides, loaded the first time `enabled` is true and kept for the session.
 *
 * `retry` is off because the chunk loader has already retried once by the time a failure
 * arrives; the next attempt is the reader's, through `refetch`. The guides never change while
 * the page is open, so nothing marks them stale.
 *
 * @param enabled - Whether the guides are wanted yet; the panel passes whether it is open.
 * @returns The query: `data` once loaded, `isError` and `refetch` for the failure state.
 *
 * @example
 * const content = useHelpContent(open);
 */
export function useHelpContent(enabled: boolean) {
  return useQuery({
    queryKey: HELP_CONTENT_KEY,
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    queryFn: async () => unwrap(await loadHelpSections())
  });
}
