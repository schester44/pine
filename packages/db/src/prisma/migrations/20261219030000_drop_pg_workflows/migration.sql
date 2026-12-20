-- pg-workflows was removed (template example only, never used). Drop the tables and the
-- pg-boss schema it created for itself. Pine's own queues live in the "pgboss" schema.
DROP TABLE IF EXISTS "workflow_runs";
DROP TABLE IF EXISTS "workflow_schema_version";
DROP SCHEMA IF EXISTS "pgboss_v12_pgworkflow" CASCADE;
