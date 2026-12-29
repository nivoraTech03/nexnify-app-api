
import {
  pgTable,
  text,
  timestamp,
  uuid,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import { googleAccounts } from "./google-accounts";
import { users } from "./users";

export const searchConsoleSites = pgTable(
  "search_console_sites",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    googleAccountId: uuid("google_account_id")
      .notNull()
      .references(() => googleAccounts.id, { onDelete: "cascade" }),

    siteUrl: text("site_url").notNull(),

    permissionLevel: text("permission_level"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("search_console_sites_account_url_unique").on(
      table.googleAccountId,
      table.siteUrl
    ),
  ]
);

export type SearchConsoleSite = typeof searchConsoleSites.$inferSelect;
export type NewSearchConsoleSite = typeof searchConsoleSites.$inferInsert;
