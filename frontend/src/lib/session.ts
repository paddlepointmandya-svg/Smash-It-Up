import { useEffect, useState } from "react";
import { type Session, getSession, refresh, useSession } from "./api";
import type { Audience } from "./types";

/**
 * One silent-refresh attempt per audience per page load. Keeping the promise (not just a flag)
 * means a second caller — React StrictMode's double effect, or two components mounting together —
 * waits for the same attempt instead of deciding "signed out" before it finishes.
 */
const attempts = new Map<Audience, Promise<unknown>>();
const settled = new Set<Audience>();

function attemptRefresh(audience: Audience): Promise<unknown> {
  let attempt = attempts.get(audience);
  if (!attempt) {
    attempt = refresh(audience)
      .catch(() => null)
      .finally(() => settled.add(audience));
    attempts.set(audience, attempt);
  }
  return attempt;
}

/** Restore a session from the httpOnly refresh cookie once per page load, then track it. */
export function useEnsureSession(audience: Audience): { session: Session | null; checking: boolean } {
  const session = useSession(audience);
  const [checking, setChecking] = useState(() => !getSession(audience) && !settled.has(audience));
  useEffect(() => {
    if (getSession(audience) || settled.has(audience)) {
      setChecking(false);
      return;
    }
    let alive = true;
    void attemptRefresh(audience).finally(() => {
      if (alive) setChecking(false);
    });
    return () => {
      alive = false;
    };
  }, [audience]);
  return { session, checking: checking && !session };
}
