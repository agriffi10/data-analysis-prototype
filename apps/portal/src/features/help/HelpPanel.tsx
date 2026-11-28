import {useRef} from 'react';
import {Link} from '../../lib/navigation';
import {Button} from '../../components/Button';
import {Drawer} from '../../components/Drawer';
import {HelpGuideCard} from './HelpGuideCard';
import {useHelpContent} from './useHelpContent';
import {useVisibleHelpSections} from './visibleSections';
import type {HelpSection, HelpSectionId} from './help.types';

type HelpPanelProps = {
  /** Which section to render; resolved from the route by `useContextualHelp`. */
  sectionId: HelpSectionId;
  open: boolean;
  onClose: () => void;
};

/** Until the guides arrive, nothing to filter. Stable, so the filter's memo holds. */
const NO_SECTIONS: readonly HelpSection[] = [];

/**
 * One help section's guides, over whatever route is mounted — the contextual half of Help &
 * guides. The route beneath stays mounted, so a half-filled form survives reading the guide.
 *
 * The guides are loaded the first time the panel opens, not with the header that every page
 * carries. Until they arrive the panel says so; if they cannot be fetched it says that, with a
 * way to try again. Both states are headed `Help`, since the section's name is in the guides.
 *
 * The section comes from the same flag-filtered set the full page renders, never from the raw
 * content: a panel reading it unfiltered would show a guide `/help` hides. An id that is not in
 * that set renders nothing — the control resolves to no section in that case and navigates
 * instead, so this is a guard, not a state a user reaches.
 *
 * Escape, the focus trap, focus restoration and backdrop dismissal all come from `Drawer`,
 * including the depth dispatch that would let a dialog opened inside it take Escape first.
 *
 * @example
 * <HelpPanel sectionId="files" open={open} onClose={close} />
 */
export function HelpPanel({sectionId, open, onClose}: HelpPanelProps) {
  const content = useHelpContent(open);
  const sections = useVisibleHelpSections(content.data ?? NO_SECTIONS);
  // The one element present in every state. Pressing `Try again` removes the button, which
  // would drop focus to the page under the trap, so focus moves here first and stays here as
  // the guides replace the message.
  const bodyRef = useRef<HTMLDivElement>(null);

  if (!content.data) {
    return (
      <Drawer
        open={open}
        onClose={onClose}
        title="Help"
        closeLabel="Close help"
        mobileVariant="full-height">
        <div
          ref={bodyRef}
          tabIndex={-1}
          className="flex flex-col gap-3 outline-none">
          {content.isError ? (
            <>
              <p
                role="alert"
                className="text-sm text-text-2">
                The guides could not be loaded. Try again, and if it keeps failing, reload the page.
              </p>
              <div>
                <Button
                  onClick={() => {
                    bodyRef.current?.focus();
                    void content.refetch();
                  }}>
                  Try again
                </Button>
              </div>
            </>
          ) : (
            <p
              role="status"
              className="text-sm text-text-3">
              Loading the guides…
            </p>
          )}
        </div>
      </Drawer>
    );
  }

  const section = sections.find((candidate) => candidate.id === sectionId);
  if (!section) return null;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={section.label}
      subtitle={section.subtitle}
      closeLabel="Close help"
      mobileVariant="full-height"
      footer={
        <div className="shrink-0 border-t border-border px-5 py-3">
          {/* A standalone link has no height of its own: as a bare inline element its box is
              the font's content area — 15.5px here — not the 18px line box, which applies
              once it is no longer a bare inline box. Nothing sits next to it, so spacing
              alone already made that conformant; this is comfort rather than a fix. The 24
              is an accessibility THRESHOLD, not a spacing step, so it is written absolutely
              — a rem-derived step reads as 24.5px today and would fall under the threshold
              if the root ever shrank. */}
          <Link
            to={`/help#${section.id}`}
            className="inline-flex min-h-[24px] items-center text-sm font-medium text-accent-text underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            Open the full guide
          </Link>
        </div>
      }>
      <div
        ref={bodyRef}
        tabIndex={-1}
        className="flex flex-col gap-2.5 outline-none">
        {section.guides.map((guide, i) => (
          <HelpGuideCard
            key={guide.id}
            guide={guide}
            iconName={section.icon}
            defaultOpen={i === 0}
            clampHeading
          />
        ))}
      </div>
    </Drawer>
  );
}
