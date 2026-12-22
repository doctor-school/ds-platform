-- ADR-0016 design §2.17 (#4609) contract step: 0103 carried every name of this
-- column into event_organisations. Written by hand: the 0105 snapshot already
-- lacks the column, so drizzle-kit generates nothing for it.
ALTER TABLE "events" DROP COLUMN "partner_ref";
