-- 032 EARS-33 (#5006): the setting «Скрыть из каталога партнёров».
--
-- Additive, no backfill: every existing organisation stays not hidden.
--
-- Rollback: the previous code runs on this schema and never names the column;
-- it has neither the partner page nor the catalogue, so nothing hidden shows.
ALTER TABLE "organisations" ADD COLUMN "catalogue_hidden" boolean DEFAULT false NOT NULL;
