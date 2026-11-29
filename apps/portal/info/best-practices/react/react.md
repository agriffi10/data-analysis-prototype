---
type: Rulebook
title: "React best practices"
description: "Imperative React rules for coding agents: purity, state, effects, Hooks, performance, tooling, JSDoc, responsive design and tests."
sources:
  - id: react-rules
    resource: https://react.dev/reference/rules
    title: "Rules of React"
  - id: react-19
    resource: https://react.dev/blog/2024/12/05/react-19
    title: "React v19"
  - id: react-19-upgrade
    resource: https://react.dev/blog/2024/04/25/react-19-upgrade-guide
    title: "React 19 Upgrade Guide"
  - id: new-jsx-transform
    resource: https://legacy.reactjs.org/blog/2020/09/22/introducing-the-new-jsx-transform.html
    title: "Introducing the New JSX Transform"
  - id: react-19-2
    resource: https://react.dev/blog/2025/10/01/react-19-2
    title: "React 19.2"
  - id: use-effect-event
    resource: https://react.dev/reference/react/useEffectEvent
    title: "useEffectEvent"
  - id: react-compiler
    resource: https://react.dev/learn/react-compiler/introduction
    title: "React Compiler: Introduction"
  - id: react-compiler-target
    resource: https://react.dev/reference/react-compiler/target
    title: "React Compiler: target"
  - id: eslint-plugin-react-hooks
    resource: https://react.dev/reference/eslint-plugin-react-hooks
    title: "eslint-plugin-react-hooks"
  - id: tailwind-responsive
    resource: https://tailwindcss.com/docs/responsive-design
    title: "Responsive design - Tailwind CSS"
  - id: tanstack-retries
    resource: https://tanstack.com/query/v5/docs/framework/react/guides/query-retries
    title: "Query Retries - TanStack Query v5"
  - id: rtl-async
    resource: https://testing-library.com/docs/dom-testing-library/api-async/
    title: "Async Methods - Testing Library"
stale_after: 2027-11-02T00:00:00Z
---
# React Best Practices — Agent Reference

> Token-efficient rulebook for LLM coding agents writing/refactoring React. Each section is self-contained; load only the sections relevant to the task. Rules are imperative; ✅ = do, 🔴 = don't. Defaults assume function components + Hooks, React 19.2+ as pinned in `apps/portal/package.json` (19 is stable[^react-19]); purity and the Hooks rules (§1, §5) are the Rules of React[^react-rules]. A rule that holds only from a given version says so where it is stated.

## How to use this doc
- Find the relevant section ID(s) in the Index below.
- Read only those sections. Sections are deduplicated and cross-linked by ID (e.g. "see §6").
- When a rule conflicts with existing code style, follow the rule unless the user says otherwise; flag the conflict.

## Index
- **§1 Purity** — components/Hooks must be pure; what runs in render vs not.
- **§2 Immutability** — never mutate props, state, context, Hook args/returns, JSX-passed values.
- **§3 State modeling** — minimal state; derive don't store; where state lives.
- **§4 Rendering model** — one-way data flow; React owns calls; reconciliation & keys.
- **§5 Hooks rules** — call rules; never pass Hooks around.
- **§6 useState** — async/batched updates; updater fn; lazy init; object/array updates.
- **§7 useReducer** — when to use over useState; reducer purity; pattern; +context.
- **§8 Context** — global state; re-render pitfalls; memoize value; split contexts.
- **§9 You Might Not Need an Effect** — anti-patterns and their replacements.
- **§10 Effect fundamentals** — what an Effect is; timing; deps array; cleanup.
- **§11 Effect lifecycle** — think in synchronize/desynchronize, not mount/unmount.
- **§12 Effect dependencies** — deps must match code; remove deps by changing code; object/fn deps.
- **§13 Events vs Effects** — reactive vs non-reactive; useEffectEvent.
- **§14 Custom Hooks** — extract reusable stateful logic; naming; constraints.
- **§15 Performance** — memo/useMemo/useCallback; React Compiler note.
- **§16 Architecture & mental model** — declarative > imperative; react vs react-dom; Elements; FP principles.
- **§17 Build workflow** — Thinking in React 5-step process.
- **§18 Tooling** — StrictMode + eslint-plugin-react-hooks; never suppress the linter.
- **§19 JSDoc component docs** — document components with JSDoc for hover/usage; let TS own types; `@typedef` props, `@example`, extend HTML attrs, element-type reference; JSDoc (not inline comments) is the primary source of context.
- **§20 Responsive design** — mobile-first; the project's `tablet:`/`desktop:` breakpoint vocabulary; responsive-by-default (utilities on one tree) vs. a justified separate-markup branch; the one viewport hook (`useBreakpoint`) is mount-gating only.
- **§21 Testing** — integration-style tests; **import only the component under test**; **1–3 scenarios per component** (4–5 where earned; a dozen means split it), **arrange/act/assert**, happy path and failure path first; render real hooks/children, mock only the service boundary; one test per user-observable behavior (not per assertion); **assert the reason, never that something failed**; refusals are the half coverage cannot see; mutation-test the silent guard; the shared `renderWithProviders` + `userEvent`.

---

## §1 Purity
Components and Hooks must be pure. Purity = (a) **idempotent**: same inputs (props/state/context for components; args for Hooks) → same output, every render; (b) **no side effects in render**; (c) **no mutation of non-local values** during render.

- 🔴 No non-idempotent calls in render: `new Date()`, `Math.random()`, reading mutable globals. ✅ Move to an event handler, an Effect, or `useState(() => ...)` lazy init.
- 🔴 No side effects in render: DOM writes (`document.title = …`), network calls, mutating external state. ✅ Put them in event handlers (preferred) or Effects (last resort; see §9).
- ✅ **Local mutation is fine**: creating + mutating a value *within the same render* (e.g. build an array then `push` into it) is allowed. Mutating a value created *outside* the component is not.
- ✅ Lazy initialization with a side effect (e.g. `SomeLib.initIfNeeded()`) is acceptable if it doesn't affect other components.
- Purity is what lets React skip, pause, restart, memoize, and re-run renders, and run components on the server.
- StrictMode double-invokes renders in dev to surface impurities (§18).

## §2 Immutability
Treat all React inputs as read-only snapshots for a given render.

- 🔴 Never mutate props. ✅ Copy first: `const url = new Url(item.url, base)`.
- 🔴 Never assign to a state variable directly (`count = count + 1`). ✅ Use the setter (`setCount(count + 1)`) — only the setter queues a re-render.
- 🔴 Never mutate Hook arguments or Hook return values (they may be memoized internally → stale/incorrect results). ✅ Copy: `const next = {...icon, enabled:false}`.
- 🔴 Never mutate a value after it's been passed to JSX (React may evaluate JSX eagerly → stale UI). ✅ Create the final value before using it in JSX.
- Objects/arrays in state: produce a **new reference** to trigger re-render (`setUser({...user, ...})`, `items.map(...)`). Mutating in place keeps the same reference and React skips the update (§6).
- React detects change by reference (`Object.is`), which is *why* immutability matters (§16 FP).

## §3 State modeling
- **Minimal, complete state**: store only data that (a) changes over time AND (b) can't be computed from props/other state. If it can be derived, compute it in render — don't store it (§9).
- Test for "is this state?": unchanging → not state; comes from props → not state; computable from existing state/props → not state.
- Keep state DRY: store an array, derive its `.length`; store a `selectedId`, derive the selected item.
- **Where state lives**: find every component that uses it → their closest common parent → put state there (or lift higher / create a holder component). One-way data flow: state down via props, changes up via callbacks (§17).
- Prefer several focused state variables over one big object when fields update independently; use one object/`useReducer` when fields are interdependent (§7).
- To reset state on a prop change, prefer giving the subtree a different `key` over an Effect (§9).

## §4 Rendering model
- **React calls your components — you don't.** ✅ Use components only in JSX: `<Article />`. 🔴 Never call as functions: `{Article()}` (breaks Hooks, identity, reconciliation, optimizations).
- One-way (top-down) data flow: parents pass props to children; children request changes via callbacks passed down.
- **Reconciliation**: React diffs old vs new element trees. Same type → update props in place. Different type → destroy + rebuild subtree (and its state).
- **Keys**: give list items stable, unique `key`s so React tracks identity across reorders/inserts. 🔴 Don't use array index as key when the list can reorder/insert/delete. Changing a component's `key` remounts it and resets its state (§9).

## §5 Hooks rules
- ✅ Call Hooks only at the **top level** of a component or custom Hook — never in loops, conditions, nested functions, or after an early return.
- ✅ Call Hooks only from **React function components or custom Hooks** — never from plain JS functions.
- 🔴 Never pass a Hook around as a value, inject it as a prop, or build higher-order Hooks (`withLogging(useData)`). ✅ Call Hooks statically/inline; put conditional behavior *inside* the Hook.
- These keep call order stable across renders and preserve local reasoning.

## §6 useState
- `const [v, setV] = useState(initial)`. Setter queues a re-render with the new value.
- **State is a snapshot / async**: after `setV(x)`, the local `v` does NOT change until the next render. Don't read `v` expecting the new value immediately.
- **Updater function** for updates based on previous value: `setCount(c => c + 1)`. Required when batching multiple updates or inside closures/timeouts/Effects to avoid stale values. Three `setCount(c=>c+1)` → +3; three `setCount(count+1)` → +1 (batched, same stale `count`).
- **Lazy init** for expensive initial values: `useState(() => compute())` — fn runs once. 🔴 `useState(compute())` runs `compute()` every render.
- **Objects/arrays**: always set a new copy (`{...obj, k:v}`, `arr.map(...)`, `[...arr, x]`). Mutating + setting the same reference won't re-render (§2).
- The `set` function is stable (safe to omit from deps; §12).
- Move to `useReducer` when state grows complex/interdependent (§7).

## §7 useReducer
- `const [state, dispatch] = useReducer(reducer, initialState[, init])`. Reducer `(state, action) => newState` must be **pure** (no mutation, no side effects).
- **Use over useState when**: state is complex/nested, fields are interdependent, updates follow explicit "business action" patterns, or many actions mutate state. Use `useState` for simple, independent values.
- Benefits: centralized transition logic, self-documenting named actions, consistent derived calculations, easy unit testing (test the pure reducer directly).
- Actions: `{ type, payload? }`. Use a `switch` on `type`; always `return state` in `default`. With TS, model actions as a discriminated union for inference.
- Keep reducers lean by extracting derived calcs into helper functions. Use lazy init (3rd arg) for e.g. reading localStorage.
- **+ Context**: split into a state context and a dispatch context, wrap in a provider, expose via custom hooks — gives app-wide state without prop drilling (§8).

## §8 Context
- For sharing data across distant components without prop drilling (theme, auth, locale, user prefs). `createContext` once; `<Ctx.Provider value>` defines value for its subtree (from React 19 `<Ctx value>` does the same, and `.Provider` is slated for deprecation[^react-19]); `useContext(Ctx)` reads nearest provider (else `defaultValue`).
- **Re-render pitfall**: Provider compares `value` by `Object.is`. A fresh object literal `value={{user, setUser}}` is a new reference every render → all consumers re-render. ✅ `useMemo` the value (and `useCallback` functions in it).
- ✅ **Split contexts** by concern / by change frequency (e.g. data vs actions/dispatch) so consumers subscribe only to what they use.
- ✅ Place Providers as low in the tree as possible to limit update scope.
- ✅ Wrap context access in a custom hook (`useUser`) that throws if used outside its Provider.
- For large/complex/high-frequency global state, consider Zustand or Redux; Context is best for simple, infrequently-changing shared values.

## §9 You Might Not Need an Effect
Effects are an escape hatch for syncing with external systems. If no external system is involved, you usually don't need one. Common anti-patterns → fixes:

- **Deriving state from props/state** → 🔴 storing it in state + Effect. ✅ Compute during render: `const fullName = first + ' ' + last`.
- **Expensive derivation** → ✅ `useMemo(() => compute(a,b), [a,b])`, not an Effect (§15).
- **Resetting all state when a prop changes** → ✅ pass a different `key` to the subtree, not an Effect.
- **Adjusting some state on prop change** → ✅ compute during render, or (rarely) set state during render guarded by a `prev !== current` check; best: store an id and derive the object.
- **Logic for a user event** (POST on buy, notification on click) → ✅ put it in the event handler, not an Effect. Ask: does this run *because the component was shown* (Effect) or *because the user did X* (handler)?
- **Chains of Effects** each setting state to trigger the next → ✅ compute what you can in render; set the rest in one event handler.
- **App init once** → ✅ module-level guard or run before render; don't rely on a mount Effect (it runs twice in dev).
- **Notifying parent / lifting state** → ✅ update both in one event handler, or lift state to parent (controlled component).
- **Passing fetched data child→parent** → ✅ fetch in the parent, pass down.
- **Subscribing to an external store** → ✅ `useSyncExternalStore`, not manual Effect subscription.
- **Data fetching IS a valid Effect use**, but add a cleanup `ignore` flag to prevent race conditions; prefer a framework's data layer or a `useData` custom hook (§14). Effects run after render/commit, so Effect-then-setState causes an extra render pass.

## §10 Effect fundamentals
- Use an Effect only to **synchronize with an external system** (DOM, network, browser API, third-party widget, timers, subscriptions). First check §9.
- Shape: `useEffect(() => { /* setup */ return () => { /* cleanup */ }; }, [deps])`.
- **Timing**: runs *after* render + DOM commit, not during render.
- **Deps array**: omitted → runs every render (rarely correct); `[]` → after mount only; `[a,b]` → after mount + whenever a/b change (`Object.is` compare).
- **Cleanup** is essential: clear intervals/timeouts, remove listeners, close connections/sockets, set `ignore` flags for fetches. Runs before each re-run and on unmount. Prevents memory leaks, stale state, race conditions.
- Each Effect = one independent synchronization process. 🔴 Don't bundle unrelated logic (e.g. analytics + connection) into one Effect just because they run together — split them (§11).

## §11 Effect lifecycle
- Think from the **Effect's perspective** (start syncing / stop syncing), not the component's (mount/update/unmount). Write how to start and how to stop; React calls them as needed.
- An Effect with deps re-synchronizes whenever a dep changes: cleanup (stop) with old values → setup (start) with new values.
- In dev, React mounts→unmounts→remounts once to stress-test that cleanup works. Make Effects resilient to being run repeatedly.
- Each Effect should represent one separate sync process; deleting it shouldn't break another Effect's logic. If it would, they belong together; if not, split.

## §12 Effect dependencies
- **Deps must match the code**: every reactive value read inside the Effect must be a dep. You don't *choose* deps — the code determines them.
- **Reactive values** = props, state, and anything computed from them in the component body (incl. functions/objects declared there). All must be deps.
- Non-reactive (omit/can't be deps): values outside the component, the `useState` setter and `useRef` object (stable), and `ref.current` / mutable globals (can't be deps — read via `useSyncExternalStore` instead).
- **To remove a dep, change the code so it's no longer reactive** — don't delete it from the array:
  - Read prev state via updater fn (`setX(prev => ...)`) instead of reading `x` → drops `x` dep.
  - Move static objects/functions **outside** the component.
  - Move dynamic objects/functions **inside** the Effect (so they're not reactive).
  - Read primitive fields out of an object before the Effect (`const {roomId, serverUrl} = options`) so deps are primitives, not the object.
  - Extract non-reactive reads into an Effect Event (§13).
- **Object/function deps are dangerous**: a new reference each render makes the Effect re-run every render. Primitives compare by value; objects/functions by identity.
- 🔴 Never suppress `react-hooks/exhaustive-deps`. Suppressing it causes stale-closure bugs. Treat the lint error as a compile error and fix the code (§18).

## §13 Events vs Effects
- **Event handler logic is non-reactive**: runs only on the specific interaction; can read latest reactive values without re-running. Put interaction-caused logic here (e.g. send message on click).
- **Effect logic is reactive**: re-runs whenever a read reactive value changes. Put "stay synchronized" logic here (e.g. connect to room).
- **useEffectEvent** (new in **React 19.2**[^react-19-2], which this repo's pin satisfies) extracts a non-reactive slice out of a reactive Effect — it always sees the latest props/state but does NOT trigger re-sync. Use it when part of an Effect shouldn't react (e.g. read latest `theme`/`isMuted`/`numberOfItems`/a prop callback inside a connection Effect).
  - Declared with `const onX = useEffectEvent(() => {...})`.
  - 🔴 Omit Effect Events from the deps array (they're non-reactive; their identity changes every render). 🔴 Only call them inside Effects or other Effect Events; never during render, from an event handler, or passed to other components/Hooks[^use-effect-event]. Declare next to the Effect that uses them.
- Use it only for logic that is genuinely an event fired from an Effect, never to avoid specifying a dependency the Effect really has[^use-effect-event]. Where "react to A but not B" is that shape, it replaces suppressing the linter (§12).

## §14 Custom Hooks
- Extract shared **stateful logic** (state + Effects + other Hooks) into a `useX` function. Components express intent (`useOnlineStatus()`) instead of implementation.
- **Naming**: must start with `use` + capital. A function that calls no Hooks should NOT use the `use` prefix (make it a plain function so it can be called conditionally).
- Custom Hooks share **logic, not state** — each call has its own independent state. To share state itself, lift it up (§3).
- Custom Hooks re-run on every render, get latest props/state, and must be **pure** like components.
- ✅ Name after a concrete high-level purpose: `useData(url)`, `useChatRoom(opts)`, `useMediaQuery(q)`. 🔴 Avoid generic lifecycle wrappers: `useMount`, `useEffectOnce`, `useUpdateEffect` (they hide reactivity from the linter and don't fit the model).
- When a custom Hook takes an event-handler arg, wrap it in `useEffectEvent` so it isn't a dep (§13; React 19.2+).
- Wrapping Effects in custom Hooks makes data flow explicit and eases later migration (e.g. to `useSyncExternalStore` or `use`).

## §15 Performance
- Default: don't optimize. Add memoization only after identifying a real performance problem.
- **`useMemo(fn, deps)`** — cache an expensive calculation between renders; runs only when deps change; must be a pure calc. Don't help first render; helps updates. Measure with `console.time` before adding (significant ≈ ≥1ms; test on throttled CPU / production build).
- **`useCallback(fn, deps)`** — memoize a function reference, mainly when passing it to memoized children or as an Effect/Hook dep.
- **`React.memo(Component)`** — skip re-render when props are referentially unchanged; pair with stable props (useMemo/useCallback).
- **React Compiler** auto-memoizes much of this. It is a separate build-time tool (a Babel plugin), **not part of React 19**[^react-compiler]: it targets React 17, 18 and 19, and 17/18 need the `react-compiler-runtime` package[^react-compiler-target]. With it on: in new code rely on the compiler and keep `useMemo`/`useCallback` as escape hatches for precise control; leave existing memoization in place unless you test its removal — removing it can change the compiled output[^react-compiler]. **This repo does not enable it** (`apps/portal/vite.config.ts` calls plain `react()` and the compiler plugin is not installed), so the rules above apply as written.
- Note: splitting one state object into several variables does NOT reduce re-renders by itself; any state change re-renders the component.

## §16 Architecture & mental model
- **Declarative > imperative**: describe *what* the UI should be for the current state; let React do the DOM ops. Use `map`/`filter`, conditional rendering, and state declarations instead of manual DOM mutation.
- **`react` vs `react-dom`**: `react` is the platform-agnostic core (components, elements/Virtual DOM, Hooks, state, context, refs); `react-dom` is the browser renderer (mounting, DOM diffing/commit, events). Split enables React Native, SSR, Server Components.
- **React Elements** are plain objects (`{$$typeof, type, key, props}`; in React 19 `ref` lives in `props` and `element.ref` is deprecated[^react-19-upgrade]) describing UI. JSX `<div/>` → `jsx('div', ...)` from `react/jsx-runtime`, via the new JSX transform[^new-jsx-transform] that React 19 requires[^react-19-upgrade] → element object. `type` is a tag string or a component reference. Reconciliation diffs these objects; keys identify list items.
- **Functional-programming principles** React leans on: first-class functions (handlers, render props, HOCs), pure functions (predictable/testable/skippable renders), immutability (reference-based change detection), composition (build complex UIs from small components; prefer composition + `children` over inheritance), currying (e.g. `action => id => e => …` handlers).

## §17 Build workflow (Thinking in React)
1. **Break UI into a component hierarchy** — one component per concern; JSON shape often maps to component tree.
2. **Build a static version** — render from props only, no state; one-way data flow. (Lots of typing, little thinking.)
3. **Find minimal state** — apply the §3 "is this state?" tests.
4. **Decide where state lives** — closest common parent of all consumers (§3).
5. **Add inverse data flow** — pass setters/callbacks down so child inputs update parent state (`onChange={e => onChange(e.target.value)}`).

## §18 Tooling
- ✅ Enable **StrictMode** (`<React.StrictMode>`) in dev — double-invokes renders and remounts Effects once to surface impurities and missing cleanup. No production effect.
- ✅ Use **`eslint-plugin-react-hooks`** — enforces Hook call rules (§5) and `exhaustive-deps` (§12). Its `recommended` preset, which `apps/portal/eslint.config.js` enables, also carries compiler-diagnostic rules (`purity`, `refs`, `immutability`, `set-state-in-effect`, …) that apply even where the compiler is not adopted[^eslint-plugin-react-hooks].
- 🔴 **Never suppress the dependency linter** (`// eslint-disable-next-line react-hooks/exhaustive-deps`). It "lies" to React about what the Effect depends on and causes stale-value bugs. The linter only flags *wrong* deps, not the *best* fix — change the code instead (§12, §13). Treat lint errors as compile errors.

## §19 JSDoc component documentation
Document components with a JSDoc block so usage, prop meaning, and examples surface on hover in the editor. **This repo is TS-strict (§18/CLAUDE.md), so TypeScript owns the *types*** — use JSDoc for the *prose* (what the component does, what each prop means, examples), and let the `interface`/prop types carry the shapes. Don't restate TS types in `@param {string}` tags — duplicated types drift.

**JSDoc is the primary source of context, not inline comments.** This applies to every exported component, hook, and utility/service function, not just components.

- ✅ Put a JSDoc block above every exported component, hook, and non-trivial function: a one-line summary, then prop/param descriptions and (for components/hooks) at least one `@example`. This is what shows on hover.
- ✅ When code needs explaining, prefer expanding the JSDoc block over adding narrative comments — the doc block is discoverable (hover, IDE, generated docs); a comment buried mid-function is not.
- 🔴 **A comment names no spec, PR or issue number.** Not `SPEC-166`, not `(#252)`, not "since
  SPEC-158". A reader hitting a comment is standing in the file, not in the project's history: a
  number tells them a decision was made somewhere else and leaves them to find it, where a sentence
  tells them what is true. Write the *reason* instead — "a third copy of this would fork the
  lookup" beats "the fork SPEC-156 exists to prevent". The decision's full entry lives in
  `docs/decisions/`, findable by what it says rather than by when it happened, and a comment that
  cannot be written without citing a spec is a sign the reasoning never made it there. Enforced by
  `scripts/validate_docs.py`.
- 🔴 No verbose or paragraph-length inline comments. Keep inline comments short, sparse, and reserved for the genuinely non-obvious *why* (a tricky workaround, a non-obvious ordering requirement) — never restate *what* the next line does.
- ✅ **Types come from TS, docs from JSDoc.** Define props as a TS `interface`/`type` (repo convention: `ComponentNameProps` in `component.types.ts` or co-located); annotate meaning with `@property`/inline JSDoc on the interface members, not with typed `@param` tags that repeat the type.
- ✅ Use **`@example`** (optionally with `<caption>`) to show real usage — the highest-value part for consumers; multiple examples are fine.
- 🔴 Don't hand-write `@param {object} props` / `@returns {JSX.Element}` type tags in `.tsx` — TS already infers them, and the tags fight the compiler. ✅ Keep `@example` and descriptions; drop the type tags.

Preferred form in this repo (TS carries types; JSDoc carries docs + example):

```tsx
interface ShopLabelProps {
  /** The name of the shop */
  shopName: string;
  /** Optional class name */
  className?: string;
}

/**
 * Displays a shop name.
 *
 * @example
 * <ShopLabel shopName="My Shop" className="highlight" />
 */
export const ShopLabel = ({ shopName, className = '' }: ShopLabelProps) => {
  return <p className={className}>{shopName}</p>;
};
```

- ✅ **Extend native element props** by intersecting your props with the right React attribute type, so consumers get `onClick`, `aria-*`, etc. with correct types: `React.HTMLAttributes<HTMLParagraphElement> & ShopLabelProps`. For inputs use `React.InputHTMLAttributes<HTMLInputElement>` (gives a correctly-typed `onChange`); spread `...props` onto the element.
- ✅ **Element-type reference** (for prop/return types): `React.JSX.Element` = a single element (typical component return; React 19's types removed the global `JSX` namespace in favor of `React.JSX`[^react-19-upgrade], so a bare global `JSX.Element` is gone). `ReactNode` = the wider union (elements, arrays, strings, booleans) — use for a `children`/`fallback` prop that accepts anything renderable. `React.FC` / `React.ComponentType` = the *component itself*, for an `as`/render-component prop (`as={Badge}`), not an already-rendered element.
- If a **plain-JS** (`.jsx`) file ever needs typing without TS, the article's typed JSDoc (`@typedef`/`@param {ShopLabelProps}` / `React.HTMLAttributes<*>` intersection) is the fallback — but in this repo prefer converting to `.tsx` over annotating JS with JSDoc types.

Source: [Writing JSDoc for React Components — Thomas Schoffelen](https://schof.co/writing-jsdoc-for-react-components/).

## §20 Responsive design
The app targets three widths with **project-custom breakpoints** (SPEC-095), not Tailwind's defaults. The defaults (`sm`/`md`/`lg`/`xl`/`2xl`) are reset to `initial`[^tailwind-responsive] in `src/index.css` `@theme`; only two self-documenting prefixes compile:

| Tier | Prefix | Threshold |
|---|---|---|
| **Mobile** | base (no prefix) | `< 900px` |
| **Tablet** | `tablet:` | `900–1299px` |
| **Desktop** | `desktop:` | `≥ 1300px` |

- ✅ **Mobile-first.** Unprefixed utilities *are* the mobile (`< 900px`) layout; `tablet:` / `desktop:` layer changes on top. A prefix means "at that width **and up**".
- 🔴 **Never use a prefix to *target* mobile.** There is no lower prefix — mobile is the unprefixed base. (This is why the defaults are removed: a `md:` that secretly meant 900px is a footgun.)
- ✅ **Tablet-band-only** styles use the stacked `tablet:max-desktop:` variant (≥900 and <1300)[^tailwind-responsive]. `max-tablet:` / `max-desktop:` are also available.
- ✅ **Responsive by default (FR-008).** Restyle across breakpoints — spacing, direction, column counts, alignment, ordering, per-cell show/hide — with utility variants on **one** element (`flex-col` → `tablet:flex-row`, `grid-cols-1` → `tablet:grid-cols-3`, `hidden`/`desktop:block`, `order-*`, `gap-*`). Keep behavior, state, refs, and a11y in one place.
- ✅ **A separate component / `tablet:hidden` markup branch is allowed only when the two presentations are genuinely, structurally different** (different DOM/semantics, not just spacing) — the canonical case is the Files **data table vs. mobile card list** (SPEC-099). State the structural justification in the spec and still reuse the same data + shared child components/handlers (no forked logic).
- ✅ Two cases CSS alone can't express, which always justify a branch: **mounting cost / distinct interaction** (e.g. not mounting Monaco on phones — `hidden` still instantiates it) and **mobile-only chrome** (the `MobileActionBar`, the hamburger — `tablet:hidden`).
- ✅ Where a viewport hook is genuinely needed (**mount-gating only**, never for styling), use the one shared `useBreakpoint()` / `useIsMobile()` in `src/lib/` — not ad-hoc `matchMedia` per feature.
- 🔴 No `*Mobile`/`*Desktop` twin for a layout that is only a restyle of the same DOM.

## §21 Testing
Vitest + React Testing Library, jsdom. Tests describe **user-observable behavior**, not implementation. The goal is few, high-value tests — coverage comes from exercising real code paths, not from many shallow tests.

**The boundary: mock the SERVICE seam, nothing else.** Services (`*.service.ts`) and the API client (`lib/apiClient.ts`) are the app's only real seam — every `src/lib/*Client` AWS module is gone, and a test that names one is a test pointing at a file that no longer exists. A component/feature/hook test mocks *those* and lets the **real** hooks and **real** child components render.
- ✅ `vi.mock('./x.service')` (or `lib/apiClient` / `lib/idToken` / `lib/documentNavigation`) and drive the returned `ServiceResult`. Render the real tree.
- ✅ When you stub a module, prefer `importOriginal` and override the one export you are faking. A factory that lists exports becomes the failure case the day the module grows one — and the symptom is an unrelated suite failing on a name it never used.
- 🔴 Don't `vi.mock` the feature's own hooks (`useFileBrowser`, `useDelete`, …) or stub its child components (`MoveDialog`, `MetadataPanel`, …). Mocking the internals is what makes tests brittle *and* fragments coverage (the mocked-out code only gets covered by its own file). One integration render covers the hook, the children, and the wiring at once.
- ✅ A child that is genuinely heavy/global and covered elsewhere may be stubbed **by exception**, with a one-line `//` why (Monaco editor, the upload dropzone). Default is: don't.

**Import only the component under test.** A test file imports the parent — the page, the feature root, the dialog — and reaches everything below it by rendering. 🔴 Importing a child component, a hook or a helper *alongside* the parent to assert on it directly couples the test to a private shape, so a refactor that keeps every behaviour reads as a regression. This is the same rule the Lambda side states as "drive the handler" (`lambdas/info/best-practices/lambdas/lambdas.md` §11).

**1–3 scenarios per component**, chosen for how a user actually reaches it, not one per branch. Four or five is fine where a component genuinely earns them; a dozen is a sign the component is doing too much, and the fix is to split it (§1), not to keep the tests. **Coverage floors stay at 85% and are met this way** — if a unit cannot reach the floor from a handful of user-driven scenarios, that is the signal its scoping is wrong.

**When you split a component, split its tests too** — each extracted component or hook gets its own focused test file, not one inherited suite that still drives everything through the old parent. A split that leaves the tests where they were keeps the very shape the cap is meant to surface, and the count never comes down.

**Structure each test arrange / act / assert**, in that order and visibly: set up fixtures and mocked `ServiceResult`s, render and drive with `userEvent`, then assert. One act phase per `it` — a test that arranges, asserts, re-arranges and asserts again is two scenarios sharing a name.

**One test per behavior, not per assertion.** A single `it` may make several assertions about one user-visible outcome. 🔴 Five `it`s for "renders name / size / date / order / icon" → ✅ one `it('renders a populated folder')`. Split only when the *scenario* differs (empty vs error vs populated), not when the field differs.

**Cover the happy path and the failure path first.** Those two are what the 1–3 budget is for; a third slot goes to whichever remaining scenario a user actually hits (an empty state, a refusal). Assert the **reason** — the message, the named item — never merely that something failed.

**Use the shared harness** (`src/test/renderWithProviders.tsx`): `renderWithProviders(ui, {route, auth})` wires QueryClient (retries off) + AuthContext + the navigation seam on jsdom's own history (through `src/test/nextNavigation.ts`, Vitest's `next/navigation`) and returns `{user, queryClient, location}` — `location()` is the seam's location as it stands, which is how a test asserts where a navigation went and what it carried; `route` also takes `{pathname, search?, state?}` for a page that reads `location.state`; `path` puts `ui` at a pattern so its params resolve, and `routes` adds other patterns for a test whose subject navigates away; pass `strictMode` to run effects twice as `AppFrame` does — a `<StrictMode>` handed in as `ui` sits under the wrapper and doubles nothing; `renderHookWithProviders` wraps a hook in the same providers, with no `strictMode`. To go Back or Forward, `await traverse(-1)` from the stand-in; an in-page anchor is a real `<a href="#…">` clicked, since jsdom follows one. A page corrects its address with a same-path `navigate(…, {replace: true})`; while a router navigation is leaving the page, the seam writes that onto the entry left without re-rendering, so the navigation is not cancelled, and a user's click that must win goes through `Link`. A test whose subject is the chrome or the shell renders through `renderApp` (`src/test/appRouter.tsx`): the real chrome around the page the file system selects. Both entry points read the production area records; `renderApp` serves every page from disk, adds or replaces one through `pages`, renders the root not-found page at an address no page serves, and records a navigation to one as a document load (`documentLoads()`), as Next does. Inject auth with the `authFixtures` builders (`authenticated()`, `unauthenticated()`).
- 🔴 Don't hand-roll a `QueryClientProvider` + router wrapper per file — use the harness. A test never brings a router of its own: navigation comes from `lib/navigation`, and routes from the harness's `path` and `routes`, matched by the seam's `matchPath`, or from `renderApp`'s pages (`src/test/reactRouterSweep.test.ts` keeps react-router out).
- 🔴 **But note what "retries off" hides: a hook's own `retry` option is invisible under it.** A
  query that must not be retried — a billed or stateful call — passes identically with the option
  and without it, so deleting the line is green. Assert that one by passing a `queryClient` that
  *would* retry (`{retry: 1, retryDelay: 0}`) and counting the calls. The same caution applies to
  any behaviour the harness normalises away. The converse is visible: a hook that sets its OWN
  positive `retry` retries under the harness, at once, because its client carries `retryDelay: 0`
  — TanStack's one-second backoff[^tanstack-retries] is exactly `waitFor`'s window[^rtl-async].
- ✅ Interact with `userEvent` (`await user.click(...)`), not `fireEvent`, in new/reworked tests — it models real focus/typing.
- ✅ Query by role/label/text (`getByRole`, `findByRole`); assert what the user sees. 🔴 No `data-testid` unless there's no accessible handle.
- ✅ **Wait for the value you assert, and budget real work where it is.** A value an effect writes after the render that shows it (a persisted draft) is read inside `waitFor`, asserting the value itself. A value written through a coalesced writer (the Query and Explorer tabs, `lib/coalescedWrite.ts`) is read after a flush instead — the fake clock past its delay, an unmount, or the window's `pagehide` (the Explorer's readers call `flushStoredTabs`, which dispatches it) — and an assertion that something was NOT stored always flushes first, since it passes for the wrong reason while a write is merely pending. A wait that covers real slow work (a lazy editor, a statement run through the real workspace) gets its own `{timeout}`, or its case or `describe` a longer limit, with a one-line why. 🔴 Never raise the suite-wide `testTimeout` or cap the workers to quiet a flake: measured, neither helped (`docs/decisions/gates-and-tests/vitests-default-workers-and-test-timeout-stay-and-a-slow-file-budgets-its-own.md`).

**Assert the REASON, never that something failed.** A test that asserts a call rejected, or that
a banner appeared, passes against the neighbouring failure just as happily as against the one it
names — and the neighbouring path usually returns the same shape, which is what makes the weak
assertion look fine forever.
- ✅ Assert the machine `code` (`expect(result.error.code).toBe('QueryNotFinished')`), the sentence
  a user reads, or the named item. 🔴 `expect(result.success).toBe(false)` alone; `expect(fn).toHaveBeenCalled()` alone.
- ✅ Assert a **count** where a repeat costs something — a billed call, a mutation, a retry —
  because "it was called" cannot see a second call. 🔴 `calls[0]` indexing when the point is that
  there was only one.
- ✅ Prefer comparing against **another rule's own output** over a second copy of a literal, where
  two paths must agree. A third copy of a sentence agrees with itself while the wording moves.

**Refusals are the half of the app nothing else exercises, and coverage is close to blind to
them.** The happy path runs on every dev session and every real click; a refusal runs when a test
drives it and never otherwise. A `return` inside an `if` is one or two lines, so deleting its test
barely moves the percentage while the surrounding function stays covered.
- ✅ Every refusal a surface can produce has a test naming its reason. The mechanical check is to
  enumerate the codes a service can return against the codes its suite asserts.
- 🔴 Don't read a coverage number as evidence a guard exists. It is evidence a *line ran*.

**Mutation-test the guard whose failure would be SILENT — one, deliberately, not a sweep.** When
you write a test for something whose breakage produces no error and no visible change — a value
that must not be flattened, a call that must not be repeated, a type that must not widen — break
the production code once, watch the test redden, and revert **with the editor** (a `git checkout`
discards the fix you are also holding). This is worth a minute per load-bearing guard. Sweeping
every assertion afterwards is not: it costs a suite run each and finds what writing the test
carefully already would.

**Where a test belongs.**
- **Service unit test** (`*.service.test.ts`) — pure logic: request shaping, response parsing, `ServiceResult` wrapping, error mapping. Mock `apiRequest` here (the shared `src/test/apiMock.ts` records the route, body, query and path params of every call); keep these — they're cheap and exhaustive. Where the work moved to the API, the assertion moved with it: don't re-assert server-side arithmetic against a fake here.
- **Component/feature test** — behavior a user drives through the UI, with services mocked at the boundary. Don't re-assert service parsing here.
- **Hook test** (`renderHookWithProviders`) — only for hooks with non-trivial state/derivation not better exercised through a component.
- 🔴 Don't test the same logic at two levels. If the service test covers a parse branch, the component test asserts the *rendered outcome*, not the parse.

---

## Sources

[^react-rules]: Rules of React — https://react.dev/reference/rules
[^react-19]: React v19 — https://react.dev/blog/2024/12/05/react-19
[^react-19-upgrade]: React 19 Upgrade Guide — https://react.dev/blog/2024/04/25/react-19-upgrade-guide
[^new-jsx-transform]: Introducing the New JSX Transform — https://legacy.reactjs.org/blog/2020/09/22/introducing-the-new-jsx-transform.html
[^react-19-2]: React 19.2 — https://react.dev/blog/2025/10/01/react-19-2
[^use-effect-event]: useEffectEvent — https://react.dev/reference/react/useEffectEvent
[^react-compiler]: React Compiler: Introduction — https://react.dev/learn/react-compiler/introduction
[^react-compiler-target]: React Compiler: target — https://react.dev/reference/react-compiler/target
[^eslint-plugin-react-hooks]: eslint-plugin-react-hooks — https://react.dev/reference/eslint-plugin-react-hooks
[^tailwind-responsive]: Responsive design - Tailwind CSS — https://tailwindcss.com/docs/responsive-design
[^tanstack-retries]: Query Retries - TanStack Query v5 — https://tanstack.com/query/v5/docs/framework/react/guides/query-retries
[^rtl-async]: Async Methods - Testing Library — https://testing-library.com/docs/dom-testing-library/api-async/
