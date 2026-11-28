import HelpPage from '../HelpPage';

/**
 * Help, at `/help`, reached by the header's help control rather than the tab bar.
 *
 * Eager: this file is already loaded only on `/help`, and the guides it shows arrive with it.
 *
 * @returns The Help page.
 */
export function HelpView() {
  return <HelpPage />;
}
