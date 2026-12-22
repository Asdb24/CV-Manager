// The calls to the desktop shell (src-tauri) and the events it sends, for the settings screens
// of an installed copy. Each area names its own codes: one when there is no shell to ask, one
// for a failure the shell gave no code for.

type TauriCore = {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
};
type TauriEvent = {
  listen: (
    name: string,
    handler: (event: { payload: unknown }) => void,
  ) => Promise<() => void>;
};
type TauriGlobal = { core?: TauriCore; event?: TauriEvent };

function tauri(): Required<TauriGlobal> | null {
  const global = (globalThis as { __TAURI__?: TauriGlobal }).__TAURI__;
  return global?.core && global.event
    ? { core: global.core, event: global.event }
    : null;
}

/** Only an installed copy's own window has the shell. */
export function shellAvailable(): boolean {
  return tauri() !== null;
}

export type ShellCall = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export function shellCaller(codes: {
  unavailable: string;
  failed: string;
}): ShellCall {
  return async <T>(command: string, args?: Record<string, unknown>) => {
    const shell = tauri();
    if (!shell) throw new Error(codes.unavailable);
    try {
      return (await shell.core.invoke(command, args)) as T;
    } catch (error) {
      throw new Error(typeof error === "string" ? error : codes.failed);
    }
  };
}

/** Hears one background job of the shell (jobs.rs): `<area>-progress` and `<area>-done`. */
export async function listenJob(
  area: string,
  onProgress: (payload: unknown) => void,
  onDone: (payload: unknown) => void,
): Promise<() => void> {
  const shell = tauri();
  if (!shell) return () => undefined;
  const stops = await Promise.all([
    shell.event.listen(`${area}-progress`, (event) => {
      onProgress(event.payload);
    }),
    shell.event.listen(`${area}-done`, (event) => {
      onDone(event.payload);
    }),
  ]);
  return () => {
    stops.forEach((stop) => {
      stop();
    });
  };
}
