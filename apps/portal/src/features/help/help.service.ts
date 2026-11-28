import {toServiceError} from '../../lib/serviceResult';
import type {ServiceResult} from '../../types/service.types';
import type {HelpSection} from './help.types';

/**
 * Load the authored guides, which are a chunk of the build fetched the first time they are asked
 * for rather than code every page carries.
 *
 * The header is on every page and needs only to know whether a route has help, so the guides
 * themselves wait for the panel to open. The `/help` page imports them directly: its own view
 * is already loaded only on that route.
 *
 * A retry is a fresh call. The bundler's chunk loader retries a failed chunk once and then
 * forgets it, so a later call fetches the chunk again rather than replaying the failure.
 *
 * @returns The authored sections, or a failure when the chunk could not be fetched.
 *
 * @example
 * const result = await loadHelpSections();
 * if (result.success) render(result.data);
 */
export async function loadHelpSections(): Promise<ServiceResult<HelpSection[]>> {
  try {
    const {HELP_SECTIONS} = await import('./helpContent');
    return {success: true, data: HELP_SECTIONS};
  } catch (err) {
    return toServiceError(err, 'The guides could not be loaded.');
  }
}
