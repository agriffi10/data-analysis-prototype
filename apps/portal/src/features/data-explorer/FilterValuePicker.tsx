import {memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {Button} from '../../components/Button';
import {ErrorBanner} from '../../components/ErrorBanner';
import {Input} from '../../components/Input';
import {REFUSED_CONTROL} from '../../components/fieldStyles';
import {cx} from '../../lib/cx';
import {CostIndicator} from './CostIndicator';
import {EMPTY_DISPLAY, NULL_DISPLAY} from './cellText';
import {ALSO_SELECTED, NO_VALUES_TO_LIST, refusalOf, truncationNote, valueKey} from './columnValues';
import {operatorListsNull} from './explorationQueryOps';
import {useColumnValues, type ColumnValuesListing} from './useColumnValues';
import type {
  ColumnValueCount,
  ExplorationSource,
  FilterValueKind,
  ValueSelection,
  ValuesNarrowing
} from './dataExplorer.types';

/** One empty list, so a listing with no entries yet is the same value on every render. */
const NO_ENTRIES: ColumnValueCount[] = [];

const displayOf = (value: string | null) => (value === null ? NULL_DISPLAY : value === '' ? EMPTY_DISPLAY : value);

export type FilterValueListProps = {
  column: string;
  valueKind: FilterValueKind;
  operator: 'in' | 'notIn';
  listing: ColumnValuesListing;
  /** The asking tab's running total, for the cost line. */
  totalBytes: number;
  selection: ValueSelection;
  onSelectionChange: (next: ValueSelection) => void;
  /** The search field, for a dialog that focuses it on open. */
  searchRef?: RefObject<HTMLInputElement | null>;
};

/**
 * A column's values as checkboxes, most common first, each with how many rows hold it.
 *
 * Presentational: it is handed the listing and runs no query, so search, *Select all shown* and
 * *Clear selection* cost nothing. What it keeps for itself is *Also selected* — every value that
 * has been selected while it is open and that no entry holds — so a value outside the listing is
 * never dropped from a filter silently, and an untick can be undone. While the listing is still
 * running every selected value is there, which is what lets a dialog apply before it lands.
 *
 * A value that cannot be ticked is refused by `aria-disabled` with its reason beside it, not by
 * `disabled`, so the reason stays reachable; the click is swallowed.
 */
export function FilterValueList({
  column,
  valueKind,
  operator,
  listing,
  totalBytes,
  selection,
  onSelectionChange,
  searchRef
}: FilterValueListProps) {
  const listId = useId();
  const [search, setSearch] = useState('');
  const [seen, setSeen] = useState<string[]>(selection.values);
  const unseen = selection.values.filter((value) => !seen.includes(value));
  if (unseen.length > 0) setSeen([...seen, ...unseen]);
  // NULL is remembered the same way: a selection naming it can arrive with no entry to show it,
  // from a NULL cell before the list lands, or from a filter whose NULL the list cut at the cap.
  const [seenNull, setSeenNull] = useState(selection.includesNull);
  if (selection.includesNull && !seenNull) setSeenNull(true);

  const entries = listing.status === 'ready' ? listing.entries : NO_ENTRIES;
  const needle = search.trim().toLowerCase();
  const shown =
    needle === '' ? entries : entries.filter((entry) => displayOf(entry.value).toLowerCase().includes(needle));
  // Built once per listing and once per selection, so whether a value is listed or ticked is a
  // lookup, never a search of the other list for every row.
  const listedKeys = useMemo(
    () => new Set(entries.flatMap((entry) => (entry.value === null ? [] : [valueKey(valueKind, entry.value)]))),
    [entries, valueKind]
  );
  const selectedKeys = useMemo(
    () => new Set(selection.values.map((value) => valueKey(valueKind, value))),
    [selection.values, valueKind]
  );
  const alsoSelected = seen.filter((value) => !listedKeys.has(valueKey(valueKind, value)));
  const nullAlsoSelected = seenNull && operatorListsNull(operator) && !entries.some((entry) => entry.value === null);

  const isSelected = (value: string) => selectedKeys.has(valueKey(valueKind, value));
  const entryTicked = (entry: ColumnValueCount) =>
    entry.value === null ? !operatorListsNull(operator) || selection.includesNull : isSelected(entry.value);

  // Read by the rows' one stable handler at the moment of a tick. Set in a layout effect, so a
  // click landing between a commit and its passive effects still sees the selection it shows.
  const latest = useRef({selection, selectedKeys, valueKind, onSelectionChange});
  useLayoutEffect(() => {
    latest.current = {selection, selectedKeys, valueKind, onSelectionChange};
  });
  const toggleValue = useCallback((value: string | null) => {
    const {selection: current, selectedKeys: ticked, valueKind: kind, onSelectionChange: report} = latest.current;
    if (value === null) {
      report({...current, includesNull: !current.includesNull});
      return;
    }
    const key = valueKey(kind, value);
    report({
      ...current,
      values: ticked.has(key)
        ? current.values.filter((selected) => valueKey(kind, selected) !== key)
        : [...current.values, value]
    });
  }, []);

  const toggleAlso = (value: string) =>
    onSelectionChange({
      ...selection,
      values: selection.values.includes(value)
        ? selection.values.filter((selected) => selected !== value)
        : [...selection.values, value]
    });

  const selectAllShown = () => {
    const ticked = shown.filter((entry) => refusalOf(entry, valueKind, operator) === null);
    const values = [...selection.values];
    for (const entry of ticked) if (entry.value !== null && !isSelected(entry.value)) values.push(entry.value);
    const includesNull = selection.includesNull || ticked.some((entry) => entry.value === null);
    onSelectionChange({values, includesNull});
  };

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <Input
        ref={searchRef}
        label="Search values"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="default"
          size="sm"
          onClick={selectAllShown}>
          Select all shown
        </Button>
        <Button
          variant="default"
          size="sm"
          onClick={() => onSelectionChange({values: [], includesNull: false})}>
          Clear selection
        </Button>
      </div>

      {listing.status === 'pending' && <p className="text-sm text-text-3">Counting the values…</p>}
      {listing.status === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <ErrorBanner
            error={listing.error}
            role="status"
          />
          {listing.tryAgain && (
            <Button
              variant="default"
              size="sm"
              onClick={listing.tryAgain}>
              Try again
            </Button>
          )}
        </div>
      )}
      {listing.status === 'ready' && entries.length === 0 && <p className="text-sm text-text-2">{NO_VALUES_TO_LIST}</p>}
      {listing.status === 'ready' && listing.truncated && (
        <p className="text-xs text-text-2">{truncationNote(listing.valueCount)}</p>
      )}

      {entries.length > 0 && (
        <fieldset className="max-h-64 overflow-y-auto rounded-md border border-border">
          <legend className="sr-only">{`Values of ${column}`}</legend>
          <ul className="divide-y divide-border">
            {shown.map((entry, index) => (
              <ValueRow
                key={entry.value ?? '\u0000null'}
                value={entry.value}
                count={entry.count}
                ticked={entryTicked(entry)}
                refusal={refusalOf(entry, valueKind, operator)}
                reasonId={`${listId}-reason-${index}`}
                onToggle={toggleValue}
              />
            ))}
          </ul>
        </fieldset>
      )}

      {(alsoSelected.length > 0 || nullAlsoSelected) && (
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-text-2">{ALSO_SELECTED}</legend>
          <ul className="flex flex-col">
            {nullAlsoSelected && (
              <li>
                <label className="flex min-h-[32px] items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selection.includesNull}
                    onChange={() => onSelectionChange({...selection, includesNull: !selection.includesNull})}
                  />
                  <span className="italic text-text-3">{NULL_DISPLAY}</span>
                </label>
              </li>
            )}
            {alsoSelected.map((value) => (
              <li key={value}>
                <label className="flex min-h-[32px] items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selection.values.includes(value)}
                    onChange={() => toggleAlso(value)}
                  />
                  <span
                    title={displayOf(value)}
                    className={cx('min-w-0 truncate', value === '' ? 'italic text-text-3' : 'text-text')}>
                    {displayOf(value)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <CostIndicator
        bytesScanned={listing.status === 'ready' ? listing.bytesScanned : null}
        fromCache={listing.status === 'ready' && listing.fromCache}
        totalBytes={totalBytes}
      />
    </div>
  );
}

type ValueRowProps = {
  value: string | null;
  /** How many rows hold the value. */
  count: number;
  ticked: boolean;
  /** Why the value cannot be ticked, or null. */
  refusal: string | null;
  /** Id of the refusal's text, which the checkbox is described by. */
  reasonId: string;
  /** Ticks or unticks the value; the same function for every row and every render. */
  onToggle: (value: string | null) => void;
};

/**
 * One listed value, memoised on primitives so a tick redraws only the row it changed.
 *
 * A refused value swallows the click here, since the handler it is given is shared by every row.
 */
const ValueRow = memo(function ValueRow({value, count, ticked, refusal, reasonId, onToggle}: ValueRowProps) {
  const rows = `${count.toLocaleString('en-US')} ${count === 1 ? 'row' : 'rows'}`;
  return (
    <li>
      <label
        className={cx(
          'flex min-h-[32px] items-center gap-2 px-3 py-1 text-sm',
          refusal !== null && 'cursor-not-allowed'
        )}>
        <input
          type="checkbox"
          className={REFUSED_CONTROL}
          checked={ticked}
          aria-label={`${displayOf(value)}, ${rows}`}
          aria-disabled={refusal !== null || undefined}
          aria-describedby={refusal !== null ? reasonId : undefined}
          onChange={() => {
            if (refusal === null) onToggle(value);
          }}
        />
        <span
          aria-hidden="true"
          // A long value is cut to the row; its whole text is a hover away, so two values
          // sharing a long prefix can still be told apart.
          title={displayOf(value)}
          className={cx(
            'min-w-0 flex-1 truncate',
            value === null || value === '' || refusal !== null ? 'text-text-3' : 'text-text',
            (value === null || value === '') && 'italic'
          )}>
          {displayOf(value)}
        </span>
        <span
          aria-hidden="true"
          className="flex-none tabular-nums text-xs text-text-3">
          {rows}
        </span>
      </label>
      {refusal !== null && (
        <p
          id={reasonId}
          className="px-3 pb-1 text-xs text-text-3">
          {refusal}
        </p>
      )}
    </li>
  );
});

export type FilterValuePickerProps = {
  source: ExplorationSource;
  column: string;
  valueKind: FilterValueKind;
  operator: 'in' | 'notIn';
  /** What narrows the listing — the caller's decision; see `ValuesNarrowing`. */
  narrowing: ValuesNarrowing;
  selection: ValueSelection;
  onSelectionChange: (next: ValueSelection) => void;
  /** The search field, for a dialog that focuses it on open. */
  searchRef?: RefObject<HTMLInputElement | null>;
};

/**
 * The inline values picker: lists a column's values and lets the user tick some, for a list
 * operator to filter by.
 *
 * **Mounting it is the billed gesture** — it asks the workspace for the listing — so a surface
 * mounts it only on an explicit user action, never merely because a row with a list operator is
 * on screen. It has no dialog chrome, so a filter dialog and a condition builder can each embed it.
 */
export function FilterValuePicker({
  source,
  column,
  valueKind,
  operator,
  narrowing,
  selection,
  onSelectionChange,
  searchRef
}: FilterValuePickerProps) {
  const {listing, totalBytes} = useColumnValues({source, narrowing, column});
  return (
    <FilterValueList
      column={column}
      valueKind={valueKind}
      operator={operator}
      listing={listing}
      totalBytes={totalBytes}
      selection={selection}
      onSelectionChange={onSelectionChange}
      searchRef={searchRef}
    />
  );
}
