import { NextResponse } from 'next/server';

// The walker: one account that walks a client's Window for checks and never
// writes. See supabase/walker.sql for the database side.
//
// The database is the real fence: the walker is not a client row, so every
// client write policy is false for it, and its own policies are SELECT only.
// This is the second fence, at the route, so a walker is refused before any
// write is attempted and before anything downstream of a write (a notification
// letter, an event) can happen. It reads app_metadata, which only the service
// key can set, so nobody can mark or unmark themselves.

type MaybeUser = { app_metadata?: Record<string, unknown> | null } | null | undefined;

export function isWalker(user: MaybeUser): boolean {
  return user?.app_metadata?.walker === true;
}

/** A 403 for a walker, or null for anyone else. Call before any write. */
export function refuseWalker(user: MaybeUser): NextResponse | null {
  if (!isWalker(user)) return null;
  return NextResponse.json(
    { error: 'This account only reads. Nothing was saved.' },
    { status: 403 }
  );
}
