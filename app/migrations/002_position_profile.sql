ALTER TABLE positions ADD COLUMN compensation_amount numeric(14,2) CHECK(compensation_amount >= 0);
ALTER TABLE positions ADD COLUMN compensation_period text NOT NULL DEFAULT 'YEARLY' CHECK(compensation_period IN ('YEARLY','MONTHLY'));
ALTER TABLE positions ADD COLUMN currency text NOT NULL DEFAULT 'INR';
ALTER TABLE positions ADD COLUMN equity_percentage numeric(7,4) CHECK(equity_percentage BETWEEN 0 AND 100);
ALTER TABLE positions ADD COLUMN skills jsonb NOT NULL DEFAULT '[]';
ALTER TABLE candidate_profiles ADD COLUMN contact_email text;
ALTER TABLE candidate_profiles ADD COLUMN phone text NOT NULL DEFAULT '';
CREATE TABLE candidate_resumes (id uuid PRIMARY KEY, candidate_id uuid NOT NULL REFERENCES users(id), filename text NOT NULL, content_base64 text NOT NULL, size_bytes integer NOT NULL CHECK(size_bytes <= 5242880), created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE candidate_profiles ADD COLUMN resume_id uuid REFERENCES candidate_resumes(id);
