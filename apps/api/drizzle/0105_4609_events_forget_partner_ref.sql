-- #4609: the code no longer declares `events.partner_ref`, so this migration's
-- snapshot has no such column. The column itself stays: the release running
-- between migrate and swap, and an app rolled back to it, still name it in every
-- read and insert of `events`. Its drop is a separate PR of #4609, shipped once
-- no such release is live or a rollback target. drizzle-kit generated
-- `ALTER TABLE "events" DROP COLUMN "partner_ref"` here; do not restore it.
SELECT 1;
