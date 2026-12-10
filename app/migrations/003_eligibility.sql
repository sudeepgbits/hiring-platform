ALTER TABLE positions ADD COLUMN eligibility_config jsonb NOT NULL DEFAULT '{"questions":[],"failureAction":"REVIEW"}';
ALTER TABLE positions ADD COLUMN eligibility_version integer NOT NULL DEFAULT 1;
ALTER TABLE applications ADD COLUMN eligibility_answers jsonb NOT NULL DEFAULT '{}';
ALTER TABLE applications ADD COLUMN eligibility_result jsonb;
ALTER TABLE applications ADD COLUMN eligibility_version integer;
ALTER TABLE applications ADD COLUMN eligibility_config_snapshot jsonb;
