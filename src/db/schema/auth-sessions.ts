import {
  pgTable,
  text,
  timestamp,
  uuid,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-accounts";

export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    googleAccountId: uuid("google_account_id")
      .notNull()
      .references(() => googleAccounts.id, {
        onDelete: "cascade",
      }),

    tokenHash: text("token_hash").notNull(),

    expiresAt: timestamp("expires_at", {
      withTimezone: true,
    }).notNull(),

    revokedAt: timestamp("revoked_at", {
      withTimezone: true,
    }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    }).defaultNow().notNull(),

    lastUsedAt: timestamp("last_used_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    uniqueIndex("auth_sessions_token_hash_unique").on(
      table.tokenHash
    ),
  ]
);

export type AuthSession = typeof authSessions.$inferSelect;
export type NewAuthSession = typeof authSessions.$inferInsert;