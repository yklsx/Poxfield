import { describe, expect, it, vi } from "vitest";
import { installNavigationGuard } from "@/modules/deck-management/navigation-guard";

// The browser boundary is faked; events and propagation are real EventTarget behavior.
function browserHistory() {
  const target = new EventTarget();
  let cursor = 0;
  const entries = [
    { state: { nextOwned: "preserve" } as Record<string, unknown>, url: "/decks/one" },
  ];
  const pending: (() => void)[] = [];
  const location = { href: "http://pox.local/decks/one" };
  const history = {
    get state() {
      return entries[cursor].state;
    },
    pushState(state: Record<string, unknown>, _title: string, url?: string | URL | null) {
      entries.splice(cursor + 1);
      entries.push({ state, url: String(url ?? entries[cursor].url) });
      cursor++;
      location.href = new URL(entries[cursor].url, location.href).href;
    },
    replaceState(state: Record<string, unknown>, _title: string, url?: string | URL | null) {
      entries[cursor] = { state, url: String(url ?? entries[cursor].url) };
      location.href = new URL(entries[cursor].url, location.href).href;
    },
    go(delta: number) {
      pending.push(() => {
        cursor += delta;
        location.href = new URL(entries[cursor].url, location.href).href;
        target.dispatchEvent(
          Object.assign(new Event("popstate"), { state: entries[cursor].state }),
        );
      });
    },
  };
  return {
    target,
    history,
    location,
    flush() {
      while (pending.length) pending.shift()!();
    },
  };
}

async function install(
  browser: ReturnType<typeof browserHistory>,
  blocked: () => boolean,
  confirm: () => boolean,
) {
  return installNavigationGuard(
    {
      history: browser.history,
      location: browser.location,
      addEventListener: browser.target.addEventListener.bind(browser.target),
      removeEventListener: browser.target.removeEventListener.bind(browser.target),
    } as unknown as Parameters<typeof installNavigationGuard>[0],
    blocked,
    confirm,
  );
}

describe("unsaved deck navigation guard", () => {
  it("cancels back before the router sees it and restores the current URL and forward history", async () => {
    const browser = browserHistory();
    let blocked = false;
    const confirm = vi.fn(() => false);
    const cleanup = await install(browser, () => blocked, confirm);
    const routed = vi.fn();
    browser.target.addEventListener("popstate", routed);
    browser.history.pushState({ nextOwned: "second" }, "", "/decks/two");
    blocked = true;
    browser.history.go(-1);
    browser.flush();
    expect(browser.location.href).toBe("http://pox.local/decks/two");
    expect(browser.history.state.nextOwned).toBe("second");
    expect(routed).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(1);
    blocked = false;
    browser.history.go(-1);
    browser.flush();
    browser.history.go(1);
    browser.flush();
    expect(routed).toHaveBeenCalledTimes(2);
    expect(browser.location.href).toBe("http://pox.local/decks/two");
    cleanup();
  });

  it("cancels forward and multi-entry jumps, and allows a confirmed traversal once", async () => {
    const browser = browserHistory();
    let blocked = false;
    const confirm = vi.fn(() => false);
    const cleanup = await install(browser, () => blocked, confirm);
    browser.history.pushState({}, "", "/decks/two");
    browser.history.pushState({}, "", "/cards");
    browser.history.go(-2);
    browser.flush();
    blocked = true;
    browser.history.go(2);
    browser.flush();
    expect(browser.location.href).toBe("http://pox.local/decks/one");
    confirm.mockReturnValue(true);
    const routed = vi.fn();
    browser.target.addEventListener("popstate", routed);
    browser.history.go(1);
    browser.flush();
    expect(browser.location.href).toBe("http://pox.local/decks/two");
    expect(routed).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(2);
    cleanup();
  });

  it("protects document unload only while blocked and removes listeners on cleanup", async () => {
    const browser = browserHistory();
    let blocked = true;
    const cleanup = await install(
      browser,
      () => blocked,
      () => false,
    );
    const unloading = new Event("beforeunload", { cancelable: true });
    browser.target.dispatchEvent(unloading);
    expect(unloading.defaultPrevented).toBe(true);
    blocked = false;
    const saved = new Event("beforeunload", { cancelable: true });
    browser.target.dispatchEvent(saved);
    expect(saved.defaultPrevented).toBe(false);
    cleanup();
    blocked = true;
    const unmounted = new Event("beforeunload", { cancelable: true });
    browser.target.dispatchEvent(unmounted);
    expect(unmounted.defaultPrevented).toBe(false);
  });
});
