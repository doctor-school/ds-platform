-- 023 EARS-1: a course may lead to no document («Без документа»). Adds the value
-- only; no row uses it here and the column default stays 'certificate'.
ALTER TYPE "public"."learning_document_kind" ADD VALUE 'none';
