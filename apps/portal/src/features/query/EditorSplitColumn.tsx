import {useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject} from 'react';
import {useEditorSplit} from './useEditorSplit';
import {EditorSplitDivider} from './EditorSplitDivider';
import type {SqlEditorHandle} from './SqlEditor';

type Props = {
  /** Whose stored split to read and write; null stores nothing. */
  username: string | null;
  /** The editor's handle, re-laid-out as the pane's height lands. */
  editorRef: RefObject<SqlEditorHandle | null>;
  /** The editor pane's content. */
  editor: ReactNode;
  /** Everything below the divider. */
  results: ReactNode;
};

/**
 * The measured editor and results column: the editor pane at the split's clamped height, the
 * divider, and the results taking the rest and scrolling inside themselves.
 *
 * The split changes on every pointer move of a drag, so it lives here and nowhere above. The editor
 * and the results arrive as elements the workspace built, which are the same objects on a render
 * this component starts itself, so a drag renders this column and the divider and nothing either
 * side of them.
 *
 * Mounted only above `tablet`, so a session that starts narrow and widens measures on this mount.
 *
 * @example
 * <EditorSplitColumn username={username} editorRef={editorRef} editor={editorPane} results={resultsRegion} />
 */
export function EditorSplitColumn({username, editorRef, editor, results}: Props) {
  const columnRef = useRef<HTMLDivElement>(null);
  const [columnHeight, setColumnHeight] = useState(0);
  // A layout effect so the first paint already has the measured split; without a ResizeObserver
  // the column is measured once.
  useLayoutEffect(() => {
    const el = columnRef.current;
    if (!el) return;
    setColumnHeight(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setColumnHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const split = useEditorSplit(username, columnHeight);

  // Monaco carries its own automatic layout, which reacts a frame late; a drag is continuous, so
  // re-measure it as the pane height lands instead.
  useEffect(() => {
    editorRef.current?.layout();
  }, [editorRef, split.editorHeight]);

  return (
    <div
      ref={columnRef}
      className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        className="flex-none"
        style={{height: split.editorHeight}}>
        {editor}
      </div>

      <EditorSplitDivider
        {...split.dividerProps}
        onStep={split.step}
      />

      <div className="flex min-h-0 flex-1 flex-col">{results}</div>
    </div>
  );
}
