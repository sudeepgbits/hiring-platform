# Hiring platform — foundation milestone

A local implementation of employer approval, company-scoped positions, and candidate applications. This is not yet the complete hiring platform or a production release.

## Run locally

Use Node.js 24 LTS and npm. Dependencies are locked in package-lock.json.

```sh
npm ci
AUTH_MODE=demo npm run dev
```

Open http://localhost:5173. The demo identity selector switches between Employer, Owner, and Candidate. It is a development-only mechanism, not authentication. Demo mode binds the API to loopback and is forbidden with NODE_ENV=production. The production UI currently shows a sign-in-not-connected message rather than exposing the selector.

1. As Employer, submit company details.
2. Switch to Owner and approve the request with a reason.
3. Switch to Employer, create a draft position, and publish it.
4. Switch to Candidate, create a profile, and apply.
5. Switch to Employer to see the application.

No emails are sent. Notification and application events are recorded in the transactional outbox; a dispatcher is not implemented yet.

Without DATABASE_URL, development uses embedded PostgreSQL (PGlite) persisted under .local/database. To use Docker PostgreSQL:

```sh
docker compose up -d
AUTH_MODE=demo DATABASE_URL=postgresql://hiring:localpassword@localhost:5432/hiring npm run dev
```

The Compose database is local-only and uses a development password. Never use those credentials for a cloud database. Do not run two API processes against the same embedded database directory.

## Verification

```sh
npm test
npm run build
```

Tests default to a fresh in-memory PostgreSQL database. For an actual PostgreSQL integration run, create a dedicated empty test database and set TEST_DATABASE_URL. Tests insert records, so never point this variable at a shared or production database. Tests cover unauthorized access, pending-employer restrictions, owner approval, repeated decisions, job visibility, duplicate applications, and cross-company data isolation.

## AWS decisions

- Account verified through AWS CLI profile `nosh`: 481552726918.
- Primary region: ap-south-1 (Mumbai).
- Dedicated account separate from Nosh production.
- Cognito groups: OWNER, ADMIN, EMPLOYER, CANDIDATE.
- Owner/admin group elevation is an AWS-controlled operation; no public API assigns privileged groups.
- Employer approval is stored separately in organization_memberships and employer_approval_requests.
- Backend verifies access-token issuer, client ID, token type, algorithm, expiry, verified email, and current groups. Current group lookup requires scoped cognito-idp:AdminListGroupsForUser permission. AWS credentials belong in a workload role or secure deployment mechanism, not browser code.
- Cognito client integration and OTP screens are still to be built. The backend Cognito adapter has not been tested against a deployed pool.

## CloudFormation

`infra/data.yaml` defines private encrypted artifact storage, an encrypted SQS queue, and a dead-letter queue. Bucket retention is explicit; application retention/deletion policies still need implementation.

`infra/identity.yaml` defines an Essentials user pool, password/email-OTP sign-in options, a public app client, and four groups. It requires an SES-verified identity ARN and sender email. SES production access and actual delivery require separate setup. MFA policy for privileged users must be completed before production; the template allows optional TOTP to remain compatible with candidate email OTP.

Both templates have passed AWS ValidateTemplate (structural validation only). Neither has been deployed. No change set has been created. Compute/database templates, workload IAM, deployment pipeline, DNS/TLS, alarms, and a regional cost estimate remain to be prepared before infrastructure review. Lightsail workload credential handling must be resolved before choosing it over EC2 with an instance role.

Validation commands (read-only):

```sh
aws cloudformation validate-template --profile nosh --region ap-south-1 --template-body file://infra/data.yaml
aws cloudformation validate-template --profile nosh --region ap-south-1 --template-body file://infra/identity.yaml
```

## Implemented

- Versioned initial SQL migration and PostgreSQL adapters.
- Candidate onboarding without approval.
- Employer onboarding with a pending company membership.
- Owner/admin approval and rejection with reasons and audit events.
- Company-scoped draft and published positions.
- Candidate applications with immutable profile/job snapshots and duplicate protection.
- Transactional audit and outbox writes.
- React development workspace with loading, feedback, and empty states.

## Next milestones

1. Production Cognito signup/login/OTP UI, privileged MFA enforcement, rate limits, integration tests, and account suspension management.
2. CloudFormation compute/database/IAM/networking, SES configuration, cost review, and change set.
3. Editable profiles, secure resume uploads, scanning, consent and deletion/retention controls.
4. Published position/workflow/rubric versioning and eligibility rules.
5. Queue dispatcher, retries, AI resume evaluation, evidence reports, and stage decisions.
6. Timed assessments, isolated code execution, repository snapshots, and assignment evaluation.
7. Interview invitations, booking integration, funnel metrics, operational hardening.

Do not use this foundation with real candidate data until production authentication, deployment, privacy controls, and operational checks are complete.

## Dashboard update

Employer-facing copy now uses Manager. Positions include compensation amount/currency/monthly-or-yearly period, optional equity percentage, and skills. Candidates can edit their name, contact email, and phone, and upload/download a PDF resume (5 MB maximum). Contact email is separate from verified sign-in email. Resume versions are private and preserved in application profile snapshots. PDF content is stored in private S3 (`S3_BUCKET`, from `infra/data.yaml`), AES256-encrypted at rest, and read back through the API only for an authorised candidate or hiring team; PostgreSQL keeps the object key, byte size and SHA-256 digest, not the file. Migration 005 adds those columns. Without `S3_BUCKET`, local demo and tests use `RESUME_DIR` (default `.local/resumes`); a deployed environment refuses to start without a bucket. Existing base64 rows stay readable through a fallback and are moved by `npm run resumes:backfill` (`-- --dry-run` to preview). Signature checking is not malware scanning; add scanning before real candidate data. Migration 002 adds these fields without deleting existing records.

API defaults to port 3002; Vite proxies to it. The active preview may use 5174 when 5173 is already occupied.

## Cognito login implementation

The React authentication screen now supports passwordless registration, registration confirmation, email-OTP sign-in, resend, in-memory tokens, automatic refresh, and global sign-out. Candidate/Manager onboarding is public; Owner/Admin routing is determined by current Cognito groups from the backend. The public /api/auth/config endpoint returns only region, client ID, mode, and configuration status. Demo selection is displayed only when the backend explicitly reports demo mode.

AWS preparation: SES verification was requested for software@noshrobotics.co. The account is currently in SES sandbox. CloudFormation change set hiring-identity-dev / cognito-login-v2 is ready but has NOT been executed. It creates one Essentials user pool, one public app client, and four groups. Sender verification and deployment approval remain pending. Live code delivery has not been tested. Before allowing public signup, obtain SES production access.

After deploying identity, set AUTH_MODE=cognito, COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID from stack outputs, AWS_PROFILE=nosh locally, AWS_REGION=ap-south-1, and DATABASE_URL. Restart the API. No AWS secret belongs in frontend variables. Accounts with MFA-enabled password login are not supported by the current email-OTP screen; implement the privileged MFA login flow before production.

## Eligibility milestone

Migration 003 adds per-position screening rules and application snapshots. On a draft position, expand Eligibility questions, add numeric or yes/no requirements, choose manual review (default) or automatic closure, and save before publishing. Publishing locks the rules. Optimistic version checks prevent stale edits.

Candidates answer questions before submitting. Backend validation rejects missing, invalid, unknown, or stale-version answers. Candidates receive only public questions and simple status labels, never cutoffs or internal evaluation reports. Managers can inspect per-question evidence, filter by eligibility stage, and override decisions with a reason. Overrides preserve the original evaluation and are audited. Configuration, answers, and version are snapshotted on each application.

18 tests pass against embedded PostgreSQL and Docker PostgreSQL. No AI scoring is performed in this milestone. The application remains in demo authentication mode pending SES sender verification and Cognito deployment.

## Position-based manager workspace

Managers land on open position cards (plus saved drafts), with a create-position action and an empty state. Selecting a role opens its Needs Review list, ten-stage Kanban board, hiring team, and position details. Dragging a card or using its profile stage selector proposes a move; a reason and version check are required before saving. Closed applications have a separate view. Assignment Sent is a tracking stage only; assignment delivery is not yet connected.

Candidate panels show the submitted profile/resume, stage history, public/team notes, and private notes. Public means visible to the position hiring team only, never to candidates. Private notes are author-only even when the viewer is the hiring manager. Filtering is enforced in SQL; private note content is not copied into audit events. Notes are scoped to the candidate application for that position.

Managers assign/remove teammates by email for Assignments, Interview 1, Interview 2, Interview 3, and HR. The same person can cover multiple rounds. Teammates must sign in with the assigned verified address and have an approved Manager account. Pending accounts are marked in the team UI. Assigning a teammate grants access only to that position, not to all positions in the company. Reviewers can advance candidates only from their assigned round to the next stage; managers can move across the pipeline. Removal revokes access once no assignments remain. No invitation emails are sent by this preview.

Migration 004 preserves existing applications, placing them in Needs Review except previously rejected applications, which are Closed. The new notes, team and stage-history tables have no sample content seeded into the user's workspace.

## Application retry fix

Candidate position cards now show Applied using the position IDs returned with the candidate’s applications. Repeated or simultaneous submissions return the existing application without replacing its snapshot or creating duplicate events. Regression coverage verifies concurrent requests and immutable submitted profile data.

## Separate candidate testing and manager contact/resume view

The demo identity menu now offers Candidate 1 and Candidate 2 as independent authenticated identities. Select Candidate 2, create its profile, save contact details and upload a PDF before applying. Existing candidate history is not deleted. This selector is available only in demo mode.

The manager profile panel displays current contact email and phone in labeled fields. Resume view/download distinguishes the immutable submitted resume from any latest profile resume uploaded afterward. Both resume endpoints require position access and verify the file belongs to the applicant. Existing application snapshots are unchanged.
