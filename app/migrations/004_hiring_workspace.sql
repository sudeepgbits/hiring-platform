ALTER TABLE applications ADD COLUMN pipeline_stage text NOT NULL DEFAULT 'NEEDS_REVIEW' CHECK(pipeline_stage IN ('NEEDS_REVIEW','SHORTLISTED','ASSIGNMENT_SENT','ASSIGNMENT_RECEIVED','INTERVIEW_1','INTERVIEW_2','INTERVIEW_3','HR_ROUND','SHORTLISTED_FOR_HIRE','HIRED','CLOSED'));
ALTER TABLE applications ADD COLUMN pipeline_version integer NOT NULL DEFAULT 1;
UPDATE applications SET pipeline_stage='CLOSED' WHERE status='REJECTED';
CREATE TABLE position_team_members (
 id uuid PRIMARY KEY, position_id uuid NOT NULL REFERENCES positions(id), email text NOT NULL,
 round text NOT NULL CHECK(round IN ('ASSIGNMENTS','INTERVIEW_1','INTERVIEW_2','INTERVIEW_3','HR_ROUND')),
 added_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(position_id,email,round)
);
CREATE TABLE application_notes (
 id uuid PRIMARY KEY, application_id uuid NOT NULL REFERENCES applications(id), author_id uuid NOT NULL REFERENCES users(id),
 visibility text NOT NULL CHECK(visibility IN ('TEAM','PRIVATE')), body text NOT NULL CHECK(length(body) BETWEEN 1 AND 10000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE application_stage_history (
 id uuid PRIMARY KEY, application_id uuid NOT NULL REFERENCES applications(id), actor_id uuid NOT NULL REFERENCES users(id),
 from_stage text NOT NULL, to_stage text NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX position_team_email ON position_team_members(email,position_id);
CREATE INDEX application_notes_access ON application_notes(application_id,visibility,author_id);
CREATE INDEX pipeline_position ON applications(position_id,pipeline_stage);
