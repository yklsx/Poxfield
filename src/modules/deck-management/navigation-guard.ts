const INDEX = "poxNavigationIndex";

type GuardWindow = Pick<
  Window,
  "history" | "location" | "addEventListener" | "removeEventListener"
>;

/** Public History API only. Keep framework-owned state intact and block before router listeners. */
export function installNavigationGuard(
  target: GuardWindow,
  blocked: () => boolean,
  confirmLeave: () => boolean,
) {
  const { history } = target;
  const originalPush = history.pushState;
  const originalReplace = history.replaceState;
  let active = true;
  const indexOf = (state: unknown): number | undefined => {
    const value =
      state && typeof state === "object" ? (state as Record<string, unknown>)[INDEX] : undefined;
    return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
  };
  let current = indexOf(history.state) ?? 0;
  let restoring: number | undefined;
  const withIndex = (state: unknown, index: number) => ({
    ...(state && typeof state === "object" ? state : {}),
    [INDEX]: index,
  });
  originalReplace.call(history, withIndex(history.state, current), "");

  const push: History["pushState"] = function (state, title, url) {
    if (!active) return originalPush.call(history, state, title, url);
    const next = current + 1;
    originalPush.call(history, withIndex(state, next), title, url);
    current = next;
  };
  const replace: History["replaceState"] = function (state, title, url) {
    originalReplace.call(history, active ? withIndex(state, current) : state, title, url);
  };
  history.pushState = push;
  history.replaceState = replace;

  const traverse = (event: PopStateEvent) => {
    const next = indexOf(event.state);
    // Unmarked entries belong to another document or fragment navigation; beforeunload protects exits.
    if (next === undefined) return;
    if (restoring !== undefined) {
      event.stopImmediatePropagation();
      if (next === restoring) restoring = undefined;
      else history.go(restoring - next);
      return;
    }
    if (next === current) return;
    if (blocked() && !confirmLeave()) {
      event.stopImmediatePropagation();
      restoring = current;
      history.go(current - next);
      return;
    }
    current = next;
  };
  const unload = (event: BeforeUnloadEvent) => {
    if (!blocked()) return;
    event.preventDefault();
    event.returnValue = "";
  };
  target.addEventListener("popstate", traverse, true);
  target.addEventListener("beforeunload", unload);
  return () => {
    active = false;
    target.removeEventListener("popstate", traverse, true);
    target.removeEventListener("beforeunload", unload);
    if (history.pushState === push) history.pushState = originalPush;
    if (history.replaceState === replace) history.replaceState = originalReplace;
  };
}
