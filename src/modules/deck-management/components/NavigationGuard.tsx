"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { installNavigationGuard } from "@/modules/deck-management/navigation-guard";

type Blocker = () => boolean;
type NavigationGuard = { register: (blocker: Blocker) => () => void; confirmLeave: () => boolean };
const GuardContext = createContext<NavigationGuard | null>(null);

export function NavigationGuardProvider({ children }: { children: ReactNode }) {
  const blockers = useRef(new Set<Blocker>());
  const register = useCallback((blocker: Blocker) => {
    blockers.current.add(blocker);
    return () => {
      blockers.current.delete(blocker);
    };
  }, []);
  const blocked = useCallback(() => [...blockers.current].some((blocker) => blocker()), []);
  const confirmLeave = useCallback(
    () => !blocked() || window.confirm("You have unsaved changes. Leave this deck?"),
    [blocked],
  );
  useLayoutEffect(
    () => installNavigationGuard(window, blocked, confirmLeave),
    [blocked, confirmLeave],
  );
  return (
    <GuardContext.Provider value={{ register, confirmLeave }}>{children}</GuardContext.Provider>
  );
}

export function useUnsavedDeckGuard(unsaved: boolean) {
  const guard = useContext(GuardContext);
  const current = useRef(unsaved);
  useLayoutEffect(() => {
    current.current = unsaved;
  }, [unsaved]);
  const register = guard?.register;
  useLayoutEffect(() => register?.(() => current.current), [register]);
}

/** onNavigate leaves new tabs, downloads and in-page anchors to the browser. */
export function GuardedLink({ onNavigate, ...props }: ComponentProps<typeof Link>) {
  const guard = useContext(GuardContext);
  return (
    <Link
      {...props}
      onNavigate={(event) => {
        if (guard && !guard.confirmLeave()) {
          event.preventDefault();
          return;
        }
        onNavigate?.(event);
      }}
    />
  );
}
