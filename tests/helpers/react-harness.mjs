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
const REACT_FRAGMENT = Symbol.for("react.fragment");
const cache = new Map();

let activeRoot = null;
let currentInst = null;
let idSeq = 0;
let mountedRoots = 0;
let savedGlobals = null;

class HostNode {
  constructor(type, props) {
    this.type = type;
    this.props = props;
    this.children = [];
    this.isConnected = true;
    this.focused = false;
  }
  focus() {
    if (this.props?.disabled) return;
    this.focused = true;
    if (globalThis.document) globalThis.document.activeElement = this;
  }
  showModal() {}
  close() {}
  querySelectorAll() {
    return [];
  }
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

function toggleGlobals(install) {
  if (install) {
    if (mountedRoots++ > 0) return;
    const listeners = new Map();
    savedGlobals = {
      window: globalThis.window,
      document: globalThis.document,
      HTMLElement: globalThis.HTMLElement,
    };
    globalThis.HTMLElement ??= HostNode;
    globalThis.document ??= { activeElement: null };
    globalThis.window ??= {
      addEventListener: (t, fn) =>
        (listeners.get(t) ?? listeners.set(t, new Set()).get(t)).add(fn),
      removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
      dispatchEvent: (e) => listeners.get(e.type)?.forEach((fn) => fn(e)),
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
  const s = slot(() => ({
    value: typeof initial === "function" ? initial() : initial,
  }));
  s.set ??= (next) => {
    const value = typeof next === "function" ? next(s.value) : next;
    if (!Object.is(s.value, value)) {
      s.value = value;
      root.schedule();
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

const ReactShim = {
  Fragment,
  createElement,
  forwardRef: (render) => ({ render }),
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  useId,
  useSyncExternalStore,
};
ReactShim.default = ReactShim;
export { ReactShim as React };
const JsxRuntime = { Fragment, jsx, jsxs: jsx, jsxDEV: jsx };

function resolveTsFile(fromFile, spec) {
  const base = spec.startsWith(".")
    ? path.resolve(path.dirname(fromFile), spec)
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
    if (spec === "react/jsx-runtime" || spec === "react/jsx-dev-runtime")
      return JsxRuntime;
    if (spec === "radix-ui") {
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
          Indicator: ({ children, ...rest }) =>
            jsx("span", { ...rest, children }),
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
          Indicator: ({ children, ...rest }) =>
            jsx("div", { ...rest, children }),
        },
      };
    }
    if (spec.endsWith(".css")) return {};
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
      return node.flatMap((c, i) =>
        renderNode(c, `${loc}.${i}`, seenInst, seenHost, effects),
      );
    if (typeof node === "string" || typeof node === "number")
      return [String(node)];
    if (typeof node !== "object" || !("type" in node) || !("props" in node))
      return [];
    const { type, props: elProps, key } = node;
    const seg = key != null ? `${loc}:k:${String(key)}` : loc;
    if (type === Fragment || type === REACT_FRAGMENT)
      return renderNode(elProps.children, seg, seenInst, seenHost, effects);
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
      inst.cursor = 0;
      inst.pendingEffects = [];
      let out;
      try {
        out =
          typeof type === "function"
            ? type(elProps)
            : type.render(elProps, elProps.ref ?? null);
      } finally {
        currentInst = prev;
      }
      effects.push(...inst.pendingEffects);
      return renderNode(out, `${seg}.0`, seenInst, seenHost, effects);
    }
    if (typeof type === "string") {
      let host = hosts.get(seg);
      const isNew = !host || host.type !== type;
      if (isNew) hosts.set(seg, (host = new HostNode(type, elProps)));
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
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`waitFor timed out after ${timeoutMs}ms`));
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
      tree = [];
      waiters.clear();
      toggleGlobals(false);
    },
  };
}
