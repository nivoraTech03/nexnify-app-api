import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as usersSchema from "./schema/users";
import * as googleAccountsSchema from "./schema/google-accounts";
import * as searchConsoleSitesSchema from "./schema/search-console-sites";
import * as oauthStatesSchema from "./schema/oauth-states";
import * as oauthHandoffsSchema from "./schema/oauth-handoffs";
import * as authSessionsSchema from "./schema/auth-sessions";

export const schema = {
  ...usersSchema,
  ...googleAccountsSchema,
  ...searchConsoleSitesSchema,
  ...oauthStatesSchema,
  ...oauthHandoffsSchema,
  ...authSessionsSchema,
};

const databaseUrl = process.env.DATABASE_URL;

export const db = databaseUrl
  ? drizzle(postgres(databaseUrl, { prepare: false }), { schema })
  : null;

export function requireDb() {
  if (!db) {
    throw new Error("DATABASE_URL is not configured");
  }

  return db;
}