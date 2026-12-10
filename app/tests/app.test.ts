import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {database,migrate,type DB} from '../src/server/db';
import {createApp} from '../src/server/app';
import {createAuth,demoUsers} from '../src/server/auth';
let db:DB,app:ReturnType<typeof createApp>,positionId:string,approvalId:string;
const request=(role:string,method:'GET'|'POST',url:string,payload?:object)=>app.inject({method,url,headers:{authorization:`Bearer ${role}`},payload});
beforeAll(async()=>{db=await database(process.env.TEST_DATABASE_URL);await migrate(db);demoUsers.other={sub:'other-employer',email:'other@example.test',groups:['EMPLOYER']};app=createApp(db,createAuth({AUTH_MODE:'demo'}));},20000);
afterAll(async()=>{await app.close();await db.close();});
describe.sequential('Hiring foundation',()=>{
 it('rejects unauthenticated access',async()=>{expect((await app.inject({url:'/api/me'})).statusCode).toBe(401);});
 it('blocks demo authentication in production',()=>{expect(()=>createAuth({AUTH_MODE:'demo',NODE_ENV:'production'})).toThrow();});
 it('onboards employers as pending and denies publishing',async()=>{
  expect((await request('employer','POST','/api/onboarding',{displayName:'Employer One',accountType:'EMPLOYER',companyName:'Example',website:'https://example.com',designation:'Founder'})).statusCode).toBe(201);
  expect((await request('employer','POST','/api/employer/positions',{title:'Backend Engineer',description:'Build reliable backend services.',location:'Mumbai'})).statusCode).toBe(403);
 });
 it('prevents employers from approving themselves',async()=>{expect((await request('employer','GET','/api/admin/approvals')).statusCode).toBe(403);});
 it('allows an owner to approve once with an audit record',async()=>{
  approvalId=(await request('owner','GET','/api/admin/approvals')).json()[0].id;
  expect((await request('owner','POST',`/api/admin/approvals/${approvalId}/decision`,{decision:'APPROVED',reason:'Company verified'})).statusCode).toBe(200);
  expect((await request('owner','POST',`/api/admin/approvals/${approvalId}/decision`,{decision:'REJECTED',reason:'Duplicate decision'})).statusCode).toBe(409);
  expect((await db.query("SELECT * FROM audit_events WHERE action='EMPLOYER_APPROVED'")).rows).toHaveLength(1);
 });
 it('keeps draft jobs hidden and publishes approved employer jobs',async()=>{
  const r=await request('employer','POST','/api/employer/positions',{title:'Backend Engineer',description:'Build reliable backend services.',location:'Mumbai'});expect(r.statusCode).toBe(201);positionId=r.json().id;
  expect((await request('candidate','GET','/api/positions')).json()).toHaveLength(0);
  expect((await request('employer','POST',`/api/employer/positions/${positionId}/publish`,{})).statusCode).toBe(200);
 });
 it('onboards a candidate without approval and prevents duplicate applications',async()=>{
  expect((await request('candidate','POST','/api/onboarding',{displayName:'Candidate One',accountType:'CANDIDATE'})).statusCode).toBe(201);
  expect((await request('candidate','POST',`/api/positions/${positionId}/apply`,{})).statusCode).toBe(201);
  const repeated=await request('candidate','POST',`/api/positions/${positionId}/apply`,{});expect(repeated.statusCode).toBe(200);expect(repeated.json().alreadyApplied).toBe(true);
  expect((await request('candidate','GET','/api/applications')).json()).toHaveLength(1);
  expect((await request('candidate','GET','/api/employer/applications')).statusCode).toBe(403);
  expect((await db.query("SELECT * FROM outbox_events WHERE event_type='APPLICATION_SUBMITTED'")).rows).toHaveLength(1);
 });
 it('isolates applications and publishing across companies',async()=>{
  await request('other','POST','/api/onboarding',{displayName:'Other Employer',accountType:'EMPLOYER',companyName:'Other Co',website:'https://other.example.com',designation:'Founder'});
  const approval=(await request('owner','GET','/api/admin/approvals')).json().find((a:any)=>a.status==='PENDING');
  await request('owner','POST',`/api/admin/approvals/${approval.id}/decision`,{decision:'APPROVED',reason:'Verified'});
  expect((await request('other','GET','/api/employer/applications')).json()).toHaveLength(0);
  expect((await request('other','POST',`/api/employer/positions/${positionId}/publish`,{})).statusCode).toBe(404);
  expect((await request('employer','GET','/api/employer/applications')).json()).toHaveLength(1);
 });
 it('persists compensation, equity and skills and rejects invalid equity',async()=>{
  const fields={title:'Platform Developer',description:'Build and operate reliable systems.',location:'Remote',compensationAmount:150000,compensationPeriod:'MONTHLY',currency:'INR',equityPercentage:0.25,skills:['Python','AWS']};
  const created=await request('employer','POST','/api/employer/positions',fields);expect(created.statusCode).toBe(201);
  const position=(await request('employer','GET','/api/employer/positions')).json().find((p:any)=>p.id===created.json().id);
  expect(Number(position.compensation_amount)).toBe(150000);expect(position.compensation_period).toBe('MONTHLY');expect(Number(position.equity_percentage)).toBe(0.25);expect(position.skills).toEqual(['Python','AWS']);
  expect((await request('employer','POST','/api/employer/positions',{...fields,equityPercentage:101})).statusCode).toBe(400);
 });
 it('updates contact details without changing verified login email',async()=>{
  expect((await request('candidate','POST','/api/candidate/profile',{displayName:'Updated Candidate',email:'contact@example.test',phone:'+91 98765 43210'})).statusCode).toBe(200);
  const me=(await request('candidate','GET','/api/me')).json();expect(me.profile.contact_email).toBe('contact@example.test');expect(me.user.email).toBe('candidate@example.test');expect(me.user.display_name).toBe('Updated Candidate');
  expect((await request('employer','POST','/api/candidate/profile',{displayName:'No access',email:'contact@example.test',phone:'+91 98765 43210'})).statusCode).toBe(403);
 });
 it('stores private resume versions, blocks other users, rejects non-PDF content',async()=>{
  const content=Buffer.from('%PDF-1.4\nexample resume test fixture').toString('base64');
  const uploaded=await request('candidate','POST','/api/candidate/resume',{filename:'resume.pdf',content});expect(uploaded.statusCode).toBe(201);
  const resumeId=uploaded.json().id;
  expect((await request('candidate','GET',`/api/candidate/resume/${resumeId}`)).statusCode).toBe(200);
  expect((await request('employer','GET',`/api/candidate/resume/${resumeId}`)).statusCode).toBe(404);
  expect((await request('candidate','POST','/api/candidate/resume',{filename:'fake.pdf',content:Buffer.from('not a pdf').toString('base64')})).statusCode).toBe(400);
  expect((await request('candidate','GET','/api/me')).json().profile.resume_filename).toBe('resume.pdf');
 });

 it('screens applications with immutable rules and auditable manager overrides',async()=>{
  const created=await request('employer','POST','/api/employer/positions',{title:'Screened Engineer',description:'Build reliable systems and APIs.',location:'Bangalore'});const pid=created.json().id;
  const configuration={questions:[{id:'years',prompt:'Years of Python experience?',type:'NUMBER',operator:'GTE',threshold:2}],failureAction:'REVIEW'};
  expect((await request('other','POST',`/api/employer/positions/${pid}/eligibility`,{version:1,configuration})).statusCode).toBe(404);
  expect((await request('employer','POST',`/api/employer/positions/${pid}/eligibility`,{version:1,configuration})).statusCode).toBe(200);
  expect((await request('employer','POST',`/api/employer/positions/${pid}/eligibility`,{version:1,configuration})).statusCode).toBe(409);
  await request('employer','POST',`/api/employer/positions/${pid}/publish`,{});
  expect((await request('employer','POST',`/api/employer/positions/${pid}/eligibility`,{version:2,configuration})).statusCode).toBe(409);
  const publicPosition=(await request('candidate','GET','/api/positions')).json().find((p:any)=>p.id===pid);
  expect(publicPosition.eligibility_config).toBeUndefined();expect(publicPosition.eligibility_questions[0].threshold).toBeUndefined();
  expect((await request('candidate','POST',`/api/positions/${pid}/apply`,{})).statusCode).toBe(400);
  expect((await request('candidate','POST',`/api/positions/${pid}/apply`,{answers:{years:1},eligibilityVersion:1})).statusCode).toBe(409);
  const applied=await request('candidate','POST',`/api/positions/${pid}/apply`,{answers:{years:1},eligibilityVersion:2});expect(applied.statusCode).toBe(201);const aid=applied.json().id;
  const internal=(await request('employer','GET','/api/employer/applications')).json().find((a:any)=>a.id===aid);expect(internal.status).toBe('ELIGIBILITY_REVIEW');expect(internal.eligibility_result.checks[0].passed).toBe(false);
  const candidate=(await request('candidate','GET','/api/applications')).json().find((a:any)=>a.id===aid);expect(candidate.status).toBe('UNDER_REVIEW');expect(candidate.eligibility_result).toBeUndefined();
  expect((await request('other','POST',`/api/employer/applications/${aid}/eligibility-decision`,{decision:'ELIGIBILITY_PASS',reason:'Relevant projects'})).statusCode).toBe(404);
  expect((await request('employer','POST',`/api/employer/applications/${aid}/eligibility-decision`,{decision:'ELIGIBILITY_PASS',reason:'Relevant projects'})).statusCode).toBe(200);
  const saved=(await db.query('SELECT * FROM applications WHERE id=$1',[aid])).rows[0];expect(saved.status).toBe('ELIGIBILITY_PASS');expect(saved.eligibility_result.passed).toBe(false);expect(saved.eligibility_config_snapshot).toEqual(configuration);
  expect((await db.query("SELECT * FROM audit_events WHERE entity_id=$1 AND action='ELIGIBILITY_OVERRIDDEN'",[aid])).rows).toHaveLength(1);
 });

 it('supports per-position boards, team notes, strictly private notes and round assignments',async()=>{
  const listing=(await request('employer','GET','/api/hiring/positions')).json();expect(listing.find((p:any)=>p.id===positionId).candidate_count).toBe(1);
  expect((await request('other','GET',`/api/hiring/positions/${positionId}`)).statusCode).toBe(404);
  const board=(await request('employer','GET',`/api/hiring/positions/${positionId}`)).json();const aid=board.candidates[0].id;
  expect(board.candidates[0].pipeline_stage).toBe('NEEDS_REVIEW');
  expect((await request('employer','POST',`/api/hiring/positions/${positionId}/team`,{email:'other@example.test',round:'INTERVIEW_1'})).statusCode).toBe(201);
  expect((await request('other','GET','/api/hiring/positions')).json().some((p:any)=>p.id===positionId)).toBe(true);
  expect((await request('other','POST',`/api/hiring/positions/${positionId}/team`,{email:'another@example.test',round:'HR_ROUND'})).statusCode).toBe(403);
  await request('employer','POST',`/api/hiring/applications/${aid}/notes`,{visibility:'TEAM',body:'Visible to our hiring team'});
  await request('employer','POST',`/api/hiring/applications/${aid}/notes`,{visibility:'PRIVATE',body:'Manager private note'});
  await request('other','POST',`/api/hiring/applications/${aid}/notes`,{visibility:'PRIVATE',body:'Reviewer private note'});
  const managerNotes=(await request('employer','GET',`/api/hiring/applications/${aid}`)).json().notes;
  const reviewerNotes=(await request('other','GET',`/api/hiring/applications/${aid}`)).json().notes;
  expect(managerNotes.map((n:any)=>n.body)).toEqual(expect.arrayContaining(['Visible to our hiring team','Manager private note']));
  expect(managerNotes.some((n:any)=>n.body==='Reviewer private note')).toBe(false);
  expect(reviewerNotes.map((n:any)=>n.body)).toEqual(expect.arrayContaining(['Visible to our hiring team','Reviewer private note']));
  expect(reviewerNotes.some((n:any)=>n.body==='Manager private note')).toBe(false);
  expect((await request('candidate','GET',`/api/hiring/applications/${aid}`)).statusCode).toBe(403);
  expect((await request('candidate','POST',`/api/hiring/applications/${aid}/notes`,{visibility:'TEAM',body:'Not allowed'})).statusCode).toBe(403);
  expect((await request('other','POST',`/api/hiring/applications/${aid}/stage`,{stage:'SHORTLISTED',version:1,reason:'Good profile'})).statusCode).toBe(403);
  expect((await request('employer','POST',`/api/hiring/applications/${aid}/stage`,{stage:'INTERVIEW_1',version:1,reason:'Approved for interview'})).statusCode).toBe(200);
  expect((await request('employer','POST',`/api/hiring/applications/${aid}/stage`,{stage:'HIRED',version:1,reason:'Stale request'})).statusCode).toBe(409);
  expect((await request('other','POST',`/api/hiring/applications/${aid}/stage`,{stage:'HIRED',version:2,reason:'Cannot skip rounds'})).statusCode).toBe(403);
  expect((await request('other','POST',`/api/hiring/applications/${aid}/stage`,{stage:'INTERVIEW_2',version:2,reason:'Interview one passed'})).statusCode).toBe(200);
  const details=(await request('employer','GET',`/api/hiring/applications/${aid}`)).json();expect(details.history).toHaveLength(2);
  const team=(await request('employer','GET',`/api/hiring/positions/${positionId}`)).json().team;
  expect((await request('employer','POST',`/api/hiring/positions/${positionId}/team/${team[0].id}/remove`,{})).statusCode).toBe(200);
  expect((await request('other','GET',`/api/hiring/applications/${aid}`)).statusCode).toBe(404);
  expect((await request('other','POST',`/api/hiring/applications/${aid}/notes`,{visibility:'TEAM',body:'Access revoked'})).statusCode).toBe(404);
 });

 it('makes concurrent submissions idempotent and exposes applied position IDs',async()=>{
  const created=await request('employer','POST','/api/employer/positions',{title:'Retry-safe Engineer',description:'Build robust distributed systems.',location:'Remote'});const pid=created.json().id;
  await request('employer','POST',`/api/employer/positions/${pid}/publish`,{});
  const responses=await Promise.all([request('candidate','POST',`/api/positions/${pid}/apply`,{}),request('candidate','POST',`/api/positions/${pid}/apply`,{})]);
  expect(responses.map(r=>r.statusCode).sort()).toEqual([200,201]);expect(responses[0].json().id).toBe(responses[1].json().id);
  const aid=responses[0].json().id;const original=(await db.query('SELECT profile_snapshot FROM applications WHERE id=$1',[aid])).rows[0].profile_snapshot;
  await request('candidate','POST','/api/candidate/profile',{displayName:'Changed after submission',email:'new@example.test',phone:'+91 98765 43210'});
  const retry=await request('candidate','POST',`/api/positions/${pid}/apply`,{});expect(retry.json()).toEqual({id:aid,alreadyApplied:true});
  expect((await db.query('SELECT profile_snapshot FROM applications WHERE id=$1',[aid])).rows[0].profile_snapshot).toEqual(original);
  expect((await db.query("SELECT id FROM outbox_events WHERE aggregate_id=$1 AND event_type='APPLICATION_SUBMITTED'",[aid])).rows).toHaveLength(1);
  expect((await request('candidate','GET','/api/applications')).json().find((a:any)=>a.id===aid).position_id).toBe(pid);
 });

 it('keeps Candidate 2 independent and snapshots their details and resume',async()=>{
  expect((await request('candidate2','GET','/api/me')).json().user).toBeNull();
  expect((await request('candidate2','POST','/api/onboarding',{displayName:'Candidate Two',accountType:'CANDIDATE'})).statusCode).toBe(201);
  expect((await request('candidate2','GET','/api/applications')).json()).toHaveLength(0);
  await request('candidate2','POST','/api/candidate/profile',{displayName:'Candidate Two',email:'two@example.test',phone:'+91 99999 22222'});
  const content=Buffer.from('%PDF-1.4\nCandidate two resume').toString('base64');
  const uploaded=await request('candidate2','POST','/api/candidate/resume',{filename:'two.pdf',content});
  const applied=await request('candidate2','POST',`/api/positions/${positionId}/apply`,{});expect(applied.statusCode).toBe(201);
  const aid=applied.json().id;const detail=(await request('employer','GET',`/api/hiring/applications/${aid}`)).json();
  expect(detail.application.profile_snapshot.email).toBe('two@example.test');expect(detail.application.profile_snapshot.phone).toBe('+91 99999 22222');expect(detail.application.profile_snapshot.resume_id).toBe(uploaded.json().id);expect(detail.submittedResume.filename).toBe('two.pdf');
  expect((await request('employer','GET',`/api/hiring/applications/${aid}/resume`)).body).toBe(Buffer.from(content,'base64').toString());
  expect((await request('candidate','GET',`/api/candidate/resume/${uploaded.json().id}`)).statusCode).toBe(404);
 });
 it('shows latest contact and resume separately for older applications without changing snapshots',async()=>{
  const board=(await request('employer','GET',`/api/hiring/positions/${positionId}`)).json();const a=board.candidates.find((a:any)=>a.profile_snapshot.display_name==='Candidate One');expect(a).toBeDefined();
  const before=(await db.query('SELECT profile_snapshot FROM applications WHERE id=$1',[a.id])).rows[0].profile_snapshot;
  const detail=(await request('employer','GET',`/api/hiring/applications/${a.id}`)).json();
  expect(detail.latestProfile.email).toBe('new@example.test');expect(detail.latestProfile.phone).toBe('+91 98765 43210');expect(detail.latestProfile.resume_filename).toBe('resume.pdf');expect(detail.submittedResume).toBeNull();
  expect((await request('employer','GET',`/api/hiring/applications/${a.id}/resume`)).statusCode).toBe(404);
  expect((await request('employer','GET',`/api/hiring/applications/${a.id}/resume?source=latest`)).statusCode).toBe(200);
  expect((await request('other','GET',`/api/hiring/applications/${a.id}/resume?source=latest`)).statusCode).toBe(404);
  expect((await db.query('SELECT profile_snapshot FROM applications WHERE id=$1',[a.id])).rows[0].profile_snapshot).toEqual(before);
 });

});
