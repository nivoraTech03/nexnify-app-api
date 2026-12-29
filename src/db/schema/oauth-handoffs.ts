
import {
  pgTable,
  text,
  timestamp,
  uuid,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-accounts";

export const oauthHandoffs = pgTable(
  "oauth_handoffs",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    codeHash: text("code_hash").notNull(),

    googleAccountId: uuid("google_account_id")
      .notNull()
      .references(() => googleAccounts.id, {
        onDelete: "cascade",
      }),

    expiresAt: timestamp("expires_at", {
      withTimezone: true,
    }).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("oauth_handoffs_code_hash_unique").on(
      table.codeHash
    ),
  ]
);

export type OAuthHandoff = typeof oauthHandoffs.$inferSelect;
export type NewOAuthHandoff = typeof oauthHandoffs.$inferInsert;
