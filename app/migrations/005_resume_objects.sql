ALTER TABLE candidate_resumes ADD COLUMN object_key text;
ALTER TABLE candidate_resumes ADD COLUMN sha256 text;
ALTER TABLE candidate_resumes ALTER COLUMN content_base64 DROP NOT NULL;
CREATE INDEX candidate_resumes_object_key ON candidate_resumes(object_key);
