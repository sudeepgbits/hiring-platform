CREATE TABLE position_steps (
 id uuid PRIMARY KEY,
 position_id uuid NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
 ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 20),
 kind text NOT NULL CHECK(kind IN ('SHORTLIST','ASSIGNMENT','INTERVIEW','HR')),
 title text NOT NULL CHECK(length(title) BETWEEN 2 AND 120),
 assignment_config jsonb,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(position_id,ordinal)
);

CREATE TABLE position_step_members (
 id uuid PRIMARY KEY,
 position_id uuid NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
 step_id uuid NOT NULL REFERENCES position_steps(id) ON DELETE CASCADE,
 email text NOT NULL CHECK(email=lower(email)),
 added_by uuid REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(step_id,email)
);

CREATE INDEX position_step_member_email ON position_step_members(email,position_id);

INSERT INTO position_steps(id,position_id,ordinal,kind,title)
SELECT gen_random_uuid(),p.id,1,'SHORTLIST','Shortlisting' FROM positions p;

INSERT INTO position_steps(id,position_id,ordinal,kind,title,assignment_config)
SELECT gen_random_uuid(),p.id,2,'ASSIGNMENT','Assignment',p.assignment_config FROM positions p WHERE p.assignment_config IS NOT NULL;

INSERT INTO position_steps(id,position_id,ordinal,kind,title)
SELECT gen_random_uuid(),p.id,(CASE WHEN p.assignment_config IS NOT NULL THEN 2 ELSE 1 END)+i,'INTERVIEW','Interview '||i
FROM positions p CROSS JOIN generate_series(1,3) AS i;

INSERT INTO position_steps(id,position_id,ordinal,kind,title)
SELECT gen_random_uuid(),p.id,(CASE WHEN p.assignment_config IS NOT NULL THEN 2 ELSE 1 END)+4,'HR','HR round' FROM positions p;

INSERT INTO position_step_members(id,position_id,step_id,email,added_by,created_at)
SELECT gen_random_uuid(),t.position_id,s.id,t.email,t.added_by,t.created_at
FROM position_team_members t JOIN position_steps s ON s.position_id=t.position_id AND (
 (t.round='ASSIGNMENTS' AND s.kind='ASSIGNMENT') OR
 (t.round='INTERVIEW_1' AND s.kind='INTERVIEW' AND s.title='Interview 1') OR
 (t.round='INTERVIEW_2' AND s.kind='INTERVIEW' AND s.title='Interview 2') OR
 (t.round='INTERVIEW_3' AND s.kind='INTERVIEW' AND s.title='Interview 3') OR
 (t.round='HR_ROUND' AND s.kind='HR')
);

DROP TABLE position_team_members;

ALTER TABLE applications DROP CONSTRAINT applications_pipeline_stage_check;

ALTER TABLE applications ADD CONSTRAINT applications_pipeline_stage_check CHECK(
 pipeline_stage IN ('NEEDS_REVIEW','SHORTLISTED','ASSIGNMENT_SENT','ASSIGNMENT_RECEIVED','INTERVIEW_1','INTERVIEW_2','INTERVIEW_3','HR_ROUND','SHORTLISTED_FOR_HIRE','HIRED','CLOSED')
 OR pipeline_stage ~ '^INTERVIEW_([4-9]|1[0-9]|20)$'
 OR pipeline_stage ~ '^ASSIGNMENT_([2-9]|1[0-9]|20)_(SENT|RECEIVED)$'
);

ALTER TABLE assignment_invitations ADD COLUMN stage text;
UPDATE assignment_invitations SET stage='ASSIGNMENT_SENT';
ALTER TABLE assignment_invitations ALTER COLUMN stage SET NOT NULL;
DROP INDEX assignment_invitations_application;
CREATE UNIQUE INDEX assignment_invitations_application_stage ON assignment_invitations(application_id,stage);
