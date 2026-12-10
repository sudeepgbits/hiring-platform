CREATE TABLE users (
 id uuid PRIMARY KEY, auth_subject text UNIQUE NOT NULL, email text NOT NULL,
 display_name text NOT NULL, account_type text NOT NULL CHECK(account_type IN ('CANDIDATE','EMPLOYER')),
 status text NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','SUSPENDED')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE candidate_profiles (
 user_id uuid PRIMARY KEY REFERENCES users(id), location text NOT NULL DEFAULT '',
 experience_months integer NOT NULL DEFAULT 0 CHECK(experience_months >= 0),
 portfolio_url text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE organizations (
 id uuid PRIMARY KEY, name text NOT NULL, website text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE organization_memberships (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id),
 user_id uuid NOT NULL REFERENCES users(id), role text NOT NULL DEFAULT 'HIRING_MANAGER',
 status text NOT NULL CHECK(status IN ('PENDING','ACTIVE','REJECTED','SUSPENDED')),
 UNIQUE(organization_id,user_id)
);
CREATE TABLE employer_approval_requests (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id),
 user_id uuid NOT NULL REFERENCES users(id), designation text NOT NULL,
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','REJECTED')),
 submitted_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
 reviewed_by text, decision_reason text
);
CREATE TABLE positions (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id),
 title text NOT NULL, description text NOT NULL, location text NOT NULL,
 status text NOT NULL CHECK(status IN ('DRAFT','PUBLISHED','CLOSED')),
 created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE applications (
 id uuid PRIMARY KEY, position_id uuid NOT NULL REFERENCES positions(id),
 candidate_id uuid NOT NULL REFERENCES users(id), status text NOT NULL DEFAULT 'APPLIED',
 profile_snapshot jsonb NOT NULL, position_snapshot jsonb NOT NULL,
 submitted_at timestamptz NOT NULL DEFAULT now(), UNIQUE(position_id,candidate_id)
);
CREATE TABLE audit_events (
 id uuid PRIMARY KEY, actor_subject text NOT NULL, action text NOT NULL,
 entity_id uuid NOT NULL, details jsonb NOT NULL DEFAULT '{}', occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE outbox_events (
 id uuid PRIMARY KEY, event_type text NOT NULL, aggregate_id uuid NOT NULL,
 payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX applications_position ON applications(position_id, submitted_at);
CREATE INDEX membership_user ON organization_memberships(user_id,status);
CREATE INDEX approval_status ON employer_approval_requests(status,submitted_at);
CREATE INDEX outbox_pending ON outbox_events(created_at) WHERE published_at IS NULL;
