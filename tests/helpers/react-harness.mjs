// Minimal zero-dependency React mount harness + TSX loader for node:test.
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const ELEM = Symbol("harness.element");
const Fragment = Symbol("harness.fragment");
const CONTEXT_PROVIDER = Symbol("harness.contextProvider");
const REACT_FRAGMENT = Symbol.for("react.fragment");
const cache = new Map();

let activeRoot = null;
let currentInst = null;
let idSeq = 0;
let mountedRoots = 0;
let savedGlobals = null;
const mountedHostMaps = new Set();
const animationFrames = new Map();
let nextAnimationFrameId = 0;

function harnessRequestAnimationFrame(callback) {
  const id = ++nextAnimationFrameId;
  const timer = setTimeout(() => {
    animationFrames.delete(id);
    callback(performance.now());
  }, 0);
  timer.unref?.();
  animationFrames.set(id, timer);
  return id;
}

function harnessCancelAnimationFrame(id) {
  const timer = animationFrames.get(id);
  if (timer === undefined) return;
  animationFrames.delete(id);
  clearTimeout(timer);
}

globalThis.requestAnimationFrame ??= harnessRequestAnimationFrame;
globalThis.cancelAnimationFrame ??= harnessCancelAnimationFrame;

class HostNode {
  /** No layout runs here: every element has an empty box. */
  getBoundingClientRect() {
    return { height: 0, width: 0, top: 0, left: 0, right: 0, bottom: 0 };
  }

  constructor(type, props) {
    this.type = type;
    this.props = props;
    this.children = [];
    this.parent = null;
    this.isConnected = true;
    this.focused = false;
    this.focusVisible = false;
    this.offsetHeight = 0;
    this.offsetTop = 0;
    this.offsetParent = null;
    this.clientTop = 0;
    this.scrollWidth = 0;
    this.clientWidth = 0;
    const style = {};
    style.setProperty = (name, value) => {
      style[name] = value;
    };
    this.style = style;
  }
  setAttribute(name, value) {
    this.attributes = { ...this.attributes, [name]: String(value) };
  }
  contains(node) {
    return (
      node === this || this.children.some((child) => child?.contains?.(node))
    );
  }
  /** The first host inside this one that `pred` accepts. */
  find(pred) {
    return collectHosts(this.children, pred)[0] ?? null;
  }
  focus(options) {
    if (this.props?.disabled) return;
    this.focused = true;
    this.focusVisible = Boolean(options?.focusVisible);
    if (globalThis.document) globalThis.document.activeElement = this;
  }
  showModal() {}
  close() {}
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector) {
    return collectHosts(this.children, (node) => node.matches(selector));
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches(selector)) return node;
      node = node.parent ?? null;
    }
    return null;
  }
  matches(selector) {
    const trimmed = String(selector ?? "").trim();
    if (!trimmed) return false;
    if (trimmed === ":disabled") return Boolean(this.props?.disabled);
    if (trimmed === ":focus-visible") return Boolean(this.focusVisible);
    let rest = trimmed;
    const tagMatch = /^[a-z][a-z0-9-]*/iu.exec(rest);
    if (tagMatch) {
      if (this.type.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    const attrPattern =
      /^\[([a-zA-Z0-9_-]+)(?:(\^?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/u;
    let matchedAny = Boolean(tagMatch);
    while (rest.length > 0) {
      const attrMatch = attrPattern.exec(rest);
      if (!attrMatch) return false;
      matchedAny = true;
      const [, name, op, dq, sq, bare] = attrMatch;
      const actual = this.getAttribute(name);
      if (actual === null) return false;
      if (op) {
        const expected = dq ?? sq ?? bare ?? "";
        if (op === "=" && actual !== expected) return false;
        if (op === "^=" && !actual.startsWith(expected)) return false;
      }
      rest = rest.slice(attrMatch[0].length);
    }
    return matchedAny;
  }
  scrollTo() {}
  scrollIntoView() {}
  getAttribute(name) {
    return this.props?.[name] == null ? null : String(this.props[name]);
  }
  getClientRects() {
    return [{ width: 1, height: 1 }];
  }
  text() {
    return collectText(this.children);
  }
}

function createClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach((name) => set.add(name)),
    remove: (...names) => names.forEach((name) => set.delete(name)),
    contains: (name) => set.has(name),
    toggle: (name, force) => {
      const next = force === undefined ? !set.has(name) : Boolean(force);
      if (next) set.add(name);
      else set.delete(name);
      return next;
    },
  };
}

/** The address bar and history stack: hash changes and steps announce; pushState/replaceState do not. */
function createAddress(announce) {
  const entries = [{ hash: "", state: null }];
  let index = 0;
  const asHash = (value) => {
    const name = String(value).replace(/^#/u, "");
    return name ? `#${name}` : "";
  };
  const hashFromUrl = (url) => {
    const [, name = ""] = String(url ?? "").split("#");
    return asHash(name);
  };
  const cloneState = (state) =>
    state === undefined ? null : structuredClone(state);
  const step = (delta) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= entries.length || nextIndex === index)
      return;
    const before = entries[index].hash;
    index = nextIndex;
    const hashChanged = entries[index].hash !== before;
    queueMicrotask(() => {
      announce("popstate", { state: entries[index].state });
      if (hashChanged) announce("hashchange");
    });
  };
  return {
    location: {
      pathname: "/",
      search: "",
      get hash() {
        return entries[index].hash;
      },
      set hash(value) {
        const next = asHash(value);
        if (next === entries[index].hash) return;
        entries.splice(index + 1);
        entries.push({ hash: next, state: null });
        index = entries.length - 1;
        queueMicrotask(() => {
          announce("hashchange");
        });
      },
    },
    history: {
      get length() {
        return entries.length;
      },
      get state() {
        return entries[index].state;
      },
      replaceState(state, _title, url) {
        entries[index] = {
          hash: url === undefined ? entries[index].hash : hashFromUrl(url),
          state: cloneState(state),
        };
      },
      pushState(state, _title, url) {
        entries.splice(index + 1);
        entries.push({
          hash: url === undefined ? entries[index].hash : hashFromUrl(url),
          state: cloneState(state),
        });
        index = entries.length - 1;
      },
      back() {
        step(-1);
      },
      forward() {
        step(1);
      },
      go(delta = 0) {
        step(delta);
      },
    },
  };
}

function toggleGlobals(install) {
  if (install) {
    if (mountedRoots++ > 0) return;
    const listeners = new Map();
    savedGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      Element: globalThis.Element,
      HTMLElement: globalThis.HTMLElement,
      ResizeObserver: globalThis.ResizeObserver,
    };
    // Nothing is laid out here, so no size ever changes.
    globalThis.ResizeObserver ??= class {
      observe() {}
      disconnect() {}
    };
    globalThis.Element ??= HostNode;
    globalThis.HTMLElement ??= HostNode;
    globalThis.document ??= {
      querySelector: () => null,
      activeElement: null,
      documentElement: {
        dataset: {},
        classList: createClassList(),
        style: { colorScheme: "" },
      },
      getElementById: (id) => {
        for (const map of mountedHostMaps) {
          for (const host of map.values()) {
            if (host.isConnected && host.props?.id === id) return host;
          }
        }
        return null;
      },
    };
    globalThis.window ??= {
      document: globalThis.document,
      addEventListener: (t, fn) =>
        (listeners.get(t) ?? listeners.set(t, new Set()).get(t)).add(fn),
      removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
      dispatchEvent: (e) => listeners.get(e.type)?.forEach((fn) => fn(e)),
      ...createAddress((type, detail) =>
        listeners.get(type)?.forEach((fn) => fn({ type, ...detail })),
      ),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: (callback) =>
        globalThis.requestAnimationFrame(callback),
      cancelAnimationFrame: (id) => globalThis.cancelAnimationFrame(id),
    };
  } else if (--mountedRoots <= 0 && savedGlobals) {
    for (const [k, v] of Object.entries(savedGlobals))
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    savedGlobals = null;
  }
}

const sameDeps = (a, b) =>
  Array.isArray(a) &&
  Array.isArray(b) &&
  a.length === b.length &&
  a.every((v, i) => Object.is(v, b[i]));

function slot(init) {
  const i = currentInst.cursor++;
  return i < currentInst.hooks.length
    ? currentInst.hooks[i]
    : (currentInst.hooks[i] = init());
}

function useState(initial) {
  const root = activeRoot;
  const owner = currentInst;
  const s = slot(() => ({
    value: typeof initial === "function" ? initial() : initial,
  }));
  s.set ??= (next) => {
    const value = typeof next === "function" ? next(s.value) : next;
    if (!Object.is(s.value, value)) {
      s.value = value;
      if (currentInst === owner) owner.setInRender = true;
      else root.schedule();
    }
  };
  return [s.value, s.set];
}

const useRef = (initial) => slot(() => ({ current: initial }));
const useId = () => slot(() => `:r${++idSeq}:`);
function useMemo(fn, deps) {
  const s = slot(() => ({ init: false, deps: undefined, value: null }));
  if (!s.init || !sameDeps(s.deps, deps))
    Object.assign(s, { init: true, deps, value: fn() });
  return s.value;
}
const useCallback = (fn, deps) => useMemo(() => fn, deps);
function useEffect(fn, deps) {
  const s = slot(() => ({ mounted: false, deps: undefined, cleanup: null }));
  currentInst.pendingEffects.push({ s, fn, deps });
}
function useSyncExternalStore(subscribe, getSnapshot) {
  const root = activeRoot;
  const s = slot(() => ({
    subscribe: null,
    getSnapshot,
    snapshot: undefined,
    unsub: null,
  }));
  s.getSnapshot = getSnapshot;
  s.snapshot = getSnapshot();
  if (s.subscribe !== subscribe) {
    s.unsub?.();
    s.subscribe = subscribe;
    s.unsub = subscribe(() => {
      const next = s.getSnapshot();
      if (!Object.is(s.snapshot, next)) {
        s.snapshot = next;
        root.schedule();
      }
    });
  }
  return s.snapshot;
}

function createContext(defaultValue) {
  const ctx = {
    _currentValue: defaultValue,
    defaultValue,
    Provider: null,
  };
  ctx.Provider = { $$typeof: CONTEXT_PROVIDER, _context: ctx };
  return ctx;
}
function useContext(ctx) {
  return ctx._currentValue;
}

const jsx = (type, props, key) => ({
  $$typeof: ELEM,
  type,
  props: props ?? {},
  key: key ?? null,
});
function createElement(type, props, ...children) {
  const merged = props ? { ...props } : {};
  if (children.length === 1) merged.children = children[0];
  else if (children.length > 1) merged.children = children;
  return jsx(type, merged, merged.key);
}
const isValidElement = (node) =>
  node !== null &&
  typeof node === "object" &&
  "type" in node &&
  "props" in node;
function cloneElement(element, props, ...children) {
  const nextProps = { ...element.props, ...(props ?? {}) };
  if (children.length === 1) nextProps.children = children[0];
  else if (children.length > 1) nextProps.children = children;
  return { ...element, props: nextProps };
}
function flattenChildren(children, out = []) {
  if (children == null || typeof children === "boolean") return out;
  if (Array.isArray(children)) {
    for (const c of children) flattenChildren(c, out);
  } else {
    out.push(children);
  }
  return out;
}
const Children = {
  toArray: (children) => flattenChildren(children),
  map: (children, fn) => {
    if (children == null) return children;
    return flattenChildren(children).map((child, idx) => fn(child, idx));
  },
};

const ReactShim = {
  Fragment,
  createElement,
  cloneElement,
  isValidElement,
  Children,
  createContext,
  useContext,
  forwardRef: (render) => ({ render }),
  useState,
  useEffect,
  useLayoutEffect: useEffect,
  useRef,
  useCallback,
  useMemo,
  useId,
  useSyncExternalStore,
};
ReactShim.default = ReactShim;
export { ReactShim as React };
const JsxRuntime = { Fragment, jsx, jsxs: jsx, jsxDEV: jsx };

function mergeSlotProps(parentProps, childProps) {
  const merged = { ...parentProps, ...childProps };
  if (parentProps.className && childProps.className) {
    merged.className = `${parentProps.className} ${childProps.className}`;
  }
  if (
    typeof parentProps.onClick === "function" &&
    typeof childProps.onClick === "function"
  ) {
    merged.onClick = (event) => {
      childProps.onClick(event);
      parentProps.onClick(event);
    };
  }
  return merged;
}

const DialogContext = createContext({ open: false, onOpenChange: undefined });
const AlertDialogContext = createContext({
  open: false,
  onOpenChange: undefined,
});
const TabsContext = createContext({
  value: undefined,
  onValueChange: undefined,
});
const SelectContext = createContext({
  value: undefined,
  onValueChange: undefined,
  disabled: false,
});
const ToggleGroupContext = createContext({
  type: "single",
  value: undefined,
  onValueChange: undefined,
  disabled: false,
});

function createRadixMock() {
  return {
    Checkbox: {
      Root: ({ children, checked, onCheckedChange, ...rest }) =>
        jsx("button", {
          type: "button",
          role: "checkbox",
          "aria-checked": Boolean(checked),
          ...rest,
          onClick: () => onCheckedChange?.(!checked),
          children,
        }),
      Indicator: ({ children, ...rest }) => jsx("span", { ...rest, children }),
    },
    Progress: {
      Root: ({ children, value, max, ...rest }) =>
        jsx("div", {
          role: "progressbar",
          "aria-valuemin": 0,
          "aria-valuemax": max ?? 100,
          "aria-valuenow": value ?? undefined,
          ...rest,
          children,
        }),
      Indicator: ({ children, ...rest }) => jsx("div", { ...rest, children }),
    },
    Label: {
      Root: ({ children, ...rest }) => jsx("label", { ...rest, children }),
    },
    Slot: {
      Root: ({ children, ...rest }) => {
        if (isValidElement(children)) {
          return jsx(
            children.type,
            mergeSlotProps(rest, children.props),
            children.key,
          );
        }
        return jsx("span", { ...rest, children });
      },
    },
    Popover: {
      Root: ({ children }) => jsx(Fragment, { children }),
      Trigger: ({ children, asChild, ...rest }) =>
        asChild
          ? children
          : jsx("button", { type: "button", ...rest, children }),
      Portal: ({ children }) => jsx(Fragment, { children }),
      Content: ({ children, ...rest }) => jsx("div", { ...rest, children }),
      Anchor: ({ children, ...rest }) => jsx("div", { ...rest, children }),
    },
    Tooltip: {
      Provider: ({ children }) => jsx(Fragment, { children }),
      Root: ({ children }) => jsx(Fragment, { children }),
      Trigger: ({ children, asChild, ...rest }) =>
        asChild
          ? children
          : jsx("button", { type: "button", ...rest, children }),
      Portal: ({ children }) => jsx(Fragment, { children }),
      Content: ({ children, ...rest }) => jsx("div", { ...rest, children }),
    },
    Tabs: {
      Root: ({ children, value, onValueChange, ...rest }) =>
        jsx(TabsContext.Provider, {
          value: { value, onValueChange },
          children: jsx("div", { ...rest, children }),
        }),
      List: ({ children, ...rest }) =>
        jsx("div", { role: "tablist", ...rest, children }),
      Trigger: function TabsTrigger({ children, value, ...rest }) {
        const ctx = useContext(TabsContext);
        const active = ctx.value === value;
        return jsx("button", {
          type: "button",
          role: "tab",
          "aria-selected": active,
          "data-state": active ? "active" : "inactive",
          ...rest,
          onClick: (event) => {
            rest.onClick?.(event);
            ctx.onValueChange?.(value);
          },
          children,
        });
      },
      Content: function TabsContent({ children, value, forceMount, ...rest }) {
        const ctx = useContext(TabsContext);
        const active = ctx.value === value;
        if (!active && !forceMount) return null;
        return jsx("div", {
          role: "tabpanel",
          "data-state": active ? "active" : "inactive",
          ...rest,
          children,
        });
      },
    },
    Select: {
      Root: ({ children, value, onValueChange, disabled }) =>
        jsx(SelectContext.Provider, {
          value: { value, onValueChange, disabled: Boolean(disabled) },
          children,
        }),
      Group: ({ children, ...rest }) =>
        jsx("div", { role: "group", ...rest, children }),
      Value: ({ children, placeholder, ...rest }) =>
        jsx("span", { ...rest, children: children ?? placeholder ?? null }),
      Trigger: function SelectTrigger({ children, disabled, ...rest }) {
        const ctx = useContext(SelectContext);
        return jsx("button", {
          type: "button",
          role: "combobox",
          disabled: Boolean(disabled || ctx.disabled),
          ...rest,
          children,
        });
      },
      Icon: ({ children, asChild, ...rest }) =>
        asChild ? children : jsx("span", { ...rest, children }),
      Portal: ({ children }) => jsx(Fragment, { children }),
      Content: ({ children, ...rest }) =>
        jsx("div", { role: "listbox", ...rest, children }),
      Viewport: ({ children, ...rest }) => jsx("div", { ...rest, children }),
      Label: ({ children, ...rest }) => jsx("div", { ...rest, children }),
      Item: function SelectItem({ children, value, disabled, ...rest }) {
        const ctx = useContext(SelectContext);
        const isDisabled = Boolean(disabled || ctx.disabled);
        const selected = ctx.value === value;
        return jsx("div", {
          role: "option",
          "aria-selected": selected,
          "data-value": value,
          "data-disabled": isDisabled ? "" : undefined,
          ...rest,
          onClick: (event) => {
            rest.onClick?.(event);
            if (!isDisabled) ctx.onValueChange?.(value);
          },
          children,
        });
      },
      ItemText: ({ children, ...rest }) => jsx("span", { ...rest, children }),
      ItemIndicator: ({ children }) => jsx(Fragment, { children }),
      ScrollUpButton: ({ children, ...rest }) =>
        jsx("div", { ...rest, children }),
      ScrollDownButton: ({ children, ...rest }) =>
        jsx("div", { ...rest, children }),
      Separator: ({ ...rest }) => jsx("div", { role: "separator", ...rest }),
    },
    ToggleGroup: {
      Root: ({
        children,
        type = "single",
        value,
        onValueChange,
        disabled,
        ...rest
      }) =>
        jsx(ToggleGroupContext.Provider, {
          value: { type, value, onValueChange, disabled: Boolean(disabled) },
          children: jsx("div", { role: "group", ...rest, children }),
        }),
      Item: function ToggleGroupItem({
        children,
        value,
        disabled,
        asChild,
        ...rest
      }) {
        const ctx = useContext(ToggleGroupContext);
        const isDisabled = Boolean(disabled || ctx.disabled);
        const active =
          ctx.type === "multiple"
            ? Array.isArray(ctx.value) && ctx.value.includes(value)
            : ctx.value === value;
        const handleClick = (event) => {
          rest.onClick?.(event);
          if (isDisabled) return;
          if (ctx.type === "multiple") {
            const list = Array.isArray(ctx.value) ? ctx.value : [];
            const nextValue = active
              ? list.filter((item) => item !== value)
              : [...list, value];
            ctx.onValueChange?.(nextValue);
          } else {
            ctx.onValueChange?.(active ? "" : value);
          }
        };
        const itemProps = {
          ...(ctx.type === "single"
            ? { role: "radio", "aria-checked": active }
            : { "aria-pressed": active }),
          "data-state": active ? "on" : "off",
          disabled: isDisabled,
          ...rest,
          onClick: handleClick,
        };
        if (asChild && isValidElement(children)) {
          return jsx(
            children.type,
            mergeSlotProps(itemProps, children.props),
            children.key,
          );
        }
        return jsx("button", {
          type: "button",
          ...itemProps,
          children,
        });
      },
    },
    Dialog: {
      Root: function DialogRoot({ children, open, onOpenChange }) {
        useEffect(() => {
          if (!open || typeof window === "undefined") return;
          const onKeyDown = (event) => {
            if (event.key === "Escape") {
              event.preventDefault?.();
              onOpenChange?.(false);
            }
          };
          window.addEventListener("keydown", onKeyDown);
          return () => {
            window.removeEventListener("keydown", onKeyDown);
          };
        }, [open, onOpenChange]);
        if (!open) return null;
        return jsx(DialogContext.Provider, {
          value: { open: true, onOpenChange },
          children,
        });
      },
      Trigger: ({ children, asChild, ...rest }) =>
        asChild
          ? children
          : jsx("button", { type: "button", ...rest, children }),
      Close: function DialogClose({ children, asChild, ...rest }) {
        const ctx = useContext(DialogContext);
        const close = () => ctx.onOpenChange?.(false);
        if (asChild && isValidElement(children)) {
          return jsx(
            children.type,
            mergeSlotProps({ ...rest, onClick: close }, children.props),
            children.key,
          );
        }
        return jsx("button", {
          type: "button",
          ...rest,
          onClick: (event) => {
            rest.onClick?.(event);
            close();
          },
          children,
        });
      },
      Portal: ({ children }) => jsx(Fragment, { children }),
      Overlay: ({ ...rest }) => jsx("div", { ...rest }),
      Content: function DialogContent({ children, onCloseAutoFocus, ...rest }) {
        const openerRef = useRef(undefined);
        if (openerRef.current === undefined) {
          openerRef.current =
            typeof document === "undefined" ? null : document.activeElement;
        }
        const onCloseRef = useRef(onCloseAutoFocus);
        onCloseRef.current = onCloseAutoFocus;
        useEffect(
          () => () => {
            if (typeof document === "undefined") return;
            let prevented = false;
            const event = {
              get defaultPrevented() {
                return prevented;
              },
              preventDefault() {
                prevented = true;
              },
            };
            onCloseRef.current?.(event);
            if (
              !prevented &&
              openerRef.current &&
              typeof openerRef.current.focus === "function" &&
              openerRef.current.isConnected
            ) {
              openerRef.current.focus();
            }
          },
          [],
        );
        return jsx("div", {
          role: "dialog",
          "data-state": "open",
          ...rest,
          ...(onCloseAutoFocus !== undefined ? { onCloseAutoFocus } : {}),
          children,
        });
      },
      Title: ({ children, ...rest }) => jsx("h2", { ...rest, children }),
      Description: ({ children, ...rest }) => jsx("p", { ...rest, children }),
    },
    AlertDialog: {
      Root: function AlertDialogRoot({ children, open, onOpenChange }) {
        useEffect(() => {
          if (!open || typeof window === "undefined") return;
          const onKeyDown = (event) => {
            if (event.key === "Escape") {
              event.preventDefault?.();
              onOpenChange?.(false);
            }
          };
          window.addEventListener("keydown", onKeyDown);
          return () => {
            window.removeEventListener("keydown", onKeyDown);
          };
        }, [open, onOpenChange]);
        if (!open) return null;
        return jsx(AlertDialogContext.Provider, {
          value: { open: true, onOpenChange },
          children,
        });
      },
      Trigger: ({ children, asChild, ...rest }) =>
        asChild
          ? children
          : jsx("button", { type: "button", ...rest, children }),
      Portal: ({ children }) => jsx(Fragment, { children }),
      Overlay: ({ ...rest }) => jsx("div", { ...rest }),
      Content: ({ children, ...rest }) =>
        jsx("div", {
          role: "alertdialog",
          "data-state": "open",
          ...rest,
          children,
        }),
      Title: ({ children, ...rest }) => jsx("h2", { ...rest, children }),
      Description: ({ children, ...rest }) => jsx("p", { ...rest, children }),
      Action: ({ children, ...rest }) =>
        jsx("button", { type: "button", ...rest, children }),
      Cancel: function AlertDialogCancel({ children, ...rest }) {
        const ctx = useContext(AlertDialogContext);
        return jsx("button", {
          type: "button",
          ...rest,
          onClick: (event) => {
            rest.onClick?.(event);
            ctx.onOpenChange?.(false);
          },
          children,
        });
      },
    },
  };
}

// Primitives without a behavioural stand-in above render their children only, so a
// module that merely imports them still loads.
const passThroughPart = ({ children }) => jsx(Fragment, { children });
const radixMock = new Proxy(createRadixMock(), {
  get: (known, name) =>
    known[name] ?? new Proxy({}, { get: () => passThroughPart }),
});

function resolveTsFile(fromFile, spec) {
  const base = spec.startsWith(".")
    ? path.resolve(path.dirname(fromFile), spec)
    : spec === "@cv/ui"
      ? path.join(ROOT, "packages/ui/src/index.tsx")
      : spec.startsWith("@cv/ui/")
        ? path.join(ROOT, "packages/ui/src", spec.slice(7))
        : spec.startsWith("@cv/api-client/")
          ? path.join(ROOT, "packages/api-client/src", spec.slice(15))
          : null;
  if (!base) return null;
  return (
    [
      base,
      `${base}.tsx`,
      `${base}.ts`,
      path.join(base, "index.tsx"),
      path.join(base, "index.ts"),
    ].find((f) => existsSync(f) && statSync(f).isFile()) ?? null
  );
}

export function loadTsxModule(relOrAbsPath) {
  const abs = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : path.join(ROOT, relOrAbsPath);
  if (cache.has(abs)) return cache.get(abs).exports;
  const code = ts.transpileModule(readFileSync(abs, "utf8"), {
    fileName: abs,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  cache.set(abs, mod);
  const req = createRequire(pathToFileURL(abs));
  const customReq = (spec) => {
    if (spec === "react") return ReactShim;
    if (spec === "react-dom") return { createPortal: (children) => children };
    if (spec === "react/jsx-runtime" || spec === "react/jsx-dev-runtime")
      return JsxRuntime;
    if (spec === "radix-ui") return radixMock;
    if (spec.endsWith(".css")) return {};
    if (spec.includes("?worker") || spec.includes("?url")) return "";
    const local = resolveTsFile(abs, spec);
    return local ? loadTsxModule(local) : req(spec);
  };
  new Function("require", "module", "exports", code)(
    customReq,
    mod,
    mod.exports,
  );
  return mod.exports;
}

const collectText = (nodes) =>
  nodes
    .map((n) =>
      typeof n === "string"
        ? n
        : n instanceof HostNode
          ? collectText(n.children)
          : "",
    )
    .join("");
function collectHosts(nodes, pred, out = []) {
  for (const n of nodes)
    if (n instanceof HostNode) {
      if (pred(n)) out.push(n);
      collectHosts(n.children, pred, out);
    }
  return out;
}
const cleanupInst = (inst) =>
  inst.hooks.forEach((h) => {
    if (typeof h?.cleanup === "function") h.cleanup();
    if (typeof h?.unsub === "function") h.unsub();
  });
const setRef = (ref, val) =>
  typeof ref === "function"
    ? ref(val)
    : ref && typeof ref === "object" && (ref.current = val);

export function mount(Component, initialProps = {}) {
  toggleGlobals(true);
  let props = initialProps;
  let tree = [];
  let unmounted = false;
  let committing = false;
  let queued = false;
  let dirty = false;
  const instances = new Map();
  const hosts = new Map();
  mountedHostMaps.add(hosts);
  const waiters = new Set();

  const root = {
    schedule() {
      if (unmounted) return;
      dirty = true;
      if (committing || queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (!unmounted && dirty) commit();
      });
    },
  };

  function renderNode(node, loc, seenInst, seenHost, effects) {
    if (node == null || typeof node === "boolean") return [];
    if (Array.isArray(node))
      // As in React, a keyed child keeps its identity when its position changes.
      return node.flatMap((c, i) =>
        renderNode(
          c,
          c?.key == null ? `${loc}.${i}` : loc,
          seenInst,
          seenHost,
          effects,
        ),
      );
    if (typeof node === "string" || typeof node === "number")
      return [String(node)];
    if (typeof node !== "object" || !("type" in node) || !("props" in node))
      return [];
    const { type, props: elProps, key } = node;
    const seg = key != null ? `${loc}:k:${String(key)}` : loc;
    if (type === Fragment || type === REACT_FRAGMENT)
      return renderNode(elProps.children, seg, seenInst, seenHost, effects);
    if (
      type &&
      typeof type === "object" &&
      type.$$typeof === CONTEXT_PROVIDER
    ) {
      const ctx = type._context;
      const prevValue = ctx._currentValue;
      ctx._currentValue = elProps.value;
      try {
        return renderNode(elProps.children, seg, seenInst, seenHost, effects);
      } finally {
        ctx._currentValue = prevValue;
      }
    }
    if (typeof type === "function" || typeof type?.render === "function") {
      let inst = instances.get(seg);
      if (!inst || inst.type !== type) {
        if (inst) cleanupInst(inst);
        inst = { type, hooks: [], cursor: 0, pendingEffects: [] };
        instances.set(seg, inst);
      }
      seenInst.add(seg);
      const prev = currentInst;
      currentInst = inst;
      let out;
      try {
        // As in React, a component that sets its own state while rendering renders again at
        // once, before its children and before any effect.
        do {
          inst.setInRender = false;
          inst.cursor = 0;
          inst.pendingEffects = [];
          out =
            typeof type === "function"
              ? type(elProps)
              : type.render(elProps, elProps.ref ?? null);
        } while (inst.setInRender);
      } finally {
        currentInst = prev;
      }
      effects.push(...inst.pendingEffects);
      return renderNode(out, `${seg}.0`, seenInst, seenHost, effects);
    }
    if (typeof type === "string") {
      let host = hosts.get(seg);
      const isNew = !host || host.type !== type;
      if (isNew) {
        // Another element took this place: the one before it left the page.
        if (host) {
          host.isConnected = false;
          setRef(host.props.ref, null);
        }
        hosts.set(seg, (host = new HostNode(type, elProps)));
      }
      seenHost.add(seg);
      host.props = elProps;
      host.isConnected = true;
      host.children = renderNode(
        elProps.children,
        `${seg}.c`,
        seenInst,
        seenHost,
        effects,
      );
      for (const child of host.children) {
        if (child instanceof HostNode) child.parent = host;
      }
      setRef(elProps.ref, host);
      if (isNew && elProps.autoFocus) host.focus();
      return [host];
    }
    return [];
  }

  function commit() {
    committing = true;
    try {
      for (let pass = 0; pass < 50 && !unmounted; pass++) {
        dirty = false;
        const seenInst = new Set();
        const seenHost = new Set();
        const effects = [];
        const prevRoot = activeRoot;
        activeRoot = root;
        try {
          tree = renderNode(
            createElement(Component, props),
            "0",
            seenInst,
            seenHost,
            effects,
          );
        } finally {
          activeRoot = prevRoot;
        }
        for (const [k, inst] of [...instances])
          if (!seenInst.has(k)) {
            cleanupInst(inst);
            instances.delete(k);
          }
        for (const [k, host] of [...hosts])
          if (!seenHost.has(k)) {
            host.isConnected = false;
            setRef(host.props.ref, null);
            hosts.delete(k);
          }
        for (const { s, fn, deps } of effects)
          if (!s.mounted || !sameDeps(s.deps, deps)) {
            if (typeof s.cleanup === "function") s.cleanup();
            s.mounted = true;
            s.deps = deps;
            const cleanup = fn();
            s.cleanup = typeof cleanup === "function" ? cleanup : null;
          }
        if (!dirty) break;
      }
    } finally {
      committing = false;
    }
    for (const check of [...waiters]) check();
  }

  commit();
  return {
    tree: () => tree,
    text: () => collectText(tree),
    findAll: (pred) => collectHosts(tree, pred),
    find: (pred) => collectHosts(tree, pred)[0] ?? null,
    rerender(nextProps) {
      props = nextProps;
      commit();
    },
    async flush() {
      await Promise.resolve();
      if (!unmounted && dirty) commit();
    },
    waitFor(predicate, timeoutMs = 2000) {
      if (predicate()) return Promise.resolve();
      // Made here so that its stack names the wait that was not met.
      const failure = new Error(`waitFor timed out after ${timeoutMs}ms`);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(failure);
        }, timeoutMs);
        function check() {
          if (!predicate()) return;
          clearTimeout(timer);
          waiters.delete(check);
          resolve();
        }
        waiters.add(check);
      });
    },
    unmount() {
      if (unmounted) return;
      unmounted = true;
      instances.forEach(cleanupInst);
      instances.clear();
      hosts.forEach((h) => {
        h.isConnected = false;
        setRef(h.props.ref, null);
      });
      hosts.clear();
      mountedHostMaps.delete(hosts);
      tree = [];
      waiters.clear();
      toggleGlobals(false);
    },
  };
}
