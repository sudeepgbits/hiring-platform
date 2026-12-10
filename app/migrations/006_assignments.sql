ALTER TABLE positions ADD COLUMN assignment_config jsonb;
ALTER TABLE positions ADD COLUMN assignment_config_version integer NOT NULL DEFAULT 1;
ALTER TABLE positions ADD CONSTRAINT positions_assignment_config_valid
 CHECK(assignment_config IS NULL OR (jsonb_typeof(assignment_config)='object' AND length(assignment_config->>'problemStatement') BETWEEN 10 AND 20000 AND (assignment_config->>'durationDays')::int BETWEEN 1 AND 90 AND length(assignment_config->>'emailSubject') BETWEEN 3 AND 300 AND length(assignment_config->>'emailBody') BETWEEN 10 AND 10000 AND jsonb_typeof(assignment_config->'rubric')='array' AND jsonb_array_length(assignment_config->'rubric') BETWEEN 1 AND 20));
ALTER TABLE applications ADD COLUMN assignment_sent_at timestamptz;
ALTER TABLE applications ADD COLUMN assignment_due_at timestamptz;
ALTER TABLE applications ADD COLUMN assignment_submission_url text;
ALTER TABLE applications ADD COLUMN assignment_submitted_at timestamptz;
ALTER TABLE applications ADD COLUMN assignment_score jsonb;
ALTER TABLE applications ADD CONSTRAINT applications_assignment_url CHECK(assignment_submission_url IS NULL OR length(assignment_submission_url)<=2000);
CREATE TABLE assignment_invitations (
 id uuid PRIMARY KEY, application_id uuid NOT NULL REFERENCES applications(id), position_id uuid NOT NULL REFERENCES positions(id),
 sent_by uuid NOT NULL REFERENCES users(id), sent_to text NOT NULL, subject text NOT NULL, body text NOT NULL,
 due_at timestamptz NOT NULL, config_version integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX assignment_invitations_application ON assignment_invitations(application_id);
CREATE INDEX assignment_invitations_position ON assignment_invitations(position_id);
