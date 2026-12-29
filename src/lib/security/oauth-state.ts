
import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";

import { requireDb } from "@/src/db";
import { oauthStates } from "@/src/db/schema/oauth-states";

const STATE_EXPIRY_MINUTES = 10;

function hashState(state: string): string {
  return createHash("sha256").update(state).digest("hex");
}

export async function createOAuthState(): Promise<string> {
  const db = requireDb();

  // Remove expired states
  await db
    .delete(oauthStates)
    .where(lt(oauthStates.expiresAt, new Date()));

  // Generate a cryptographically secure random state
  const state = randomBytes(32).toString("base64url");

  const expiresAt = new Date(
    Date.now() + STATE_EXPIRY_MINUTES * 60 * 1000
  );

  await db.insert(oauthStates).values({
    stateHash: hashState(state),
    expiresAt,
  });

  return state;
}

export async function consumeOAuthState(
  state: string
): Promise<boolean> {
  if (!state || state.length > 256) {
    return false;
  }

  const db = requireDb();

  const result = await db
    .delete(oauthStates)
    .where(
      and(
        eq(oauthStates.stateHash, hashState(state)),
        gt(oauthStates.expiresAt, new Date())
      )
    )
    .returning({ id: oauthStates.id });

  // State is accepted only once and only before expiry
  return result.length === 1;
}
