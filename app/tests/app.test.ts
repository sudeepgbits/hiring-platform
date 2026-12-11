import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {database,migrate,type DB} from '../src/server/db';
import {createApp} from '../src/server/app';
import {createAuth,demoUsers} from '../src/server/auth';
import {memoryStore} from '../src/server/storage';
let db:DB,app:ReturnType<typeof createApp>,positionId:string,approvalId:string;
const request=(role:string,method:'GET'|'POST',url:string,payload?:object)=>app.inject({method,url,headers:{authorization:`Bearer ${role}`},payload});
beforeAll(async()=>{db=await database(process.env.TEST_DATABASE_URL);await migrate(db);demoUsers.other={sub:'other-employer',email:'other@example.test',groups:['EMPLOYER']};app=createApp(db,createAuth({AUTH_MODE:'demo'}),undefined,memoryStore());},20000);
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
  expect((await request('employer','POST',`/api/employer/positions/${pid}/eligibility`,{version:2,configuration})).statusCode).toBe(200);
  const publicPosition=(await request('candidate','GET','/api/positions')).json().find((p:any)=>p.id===pid);
  expect(publicPosition.eligibility_config).toBeUndefined();expect(publicPosition.eligibility_questions[0].threshold).toBeUndefined();
  expect((await request('candidate','POST',`/api/positions/${pid}/apply`,{})).statusCode).toBe(400);
  expect((await request('candidate','POST',`/api/positions/${pid}/apply`,{answers:{years:1},eligibilityVersion:1})).statusCode).toBe(409);
  const applied=await request('candidate','POST',`/api/positions/${pid}/apply`,{answers:{years:1},eligibilityVersion:3});expect(applied.statusCode).toBe(201);const aid=applied.json().id;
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
 });
 it('runs the assignment stage end to end: brief, deadline, email, submission link and rubric score',async()=>{
  const call=(role:string,method:string,url:string,payload?:object)=>app.inject({method:method as any,url,headers:{authorization:`Bearer ${role}`},payload});
  const configuration={problemStatement:'Build a small HTTP service that stores bookmarks in Postgres and returns JSON.',durationDays:5,emailSubject:'Your take-home assignment',emailBody:'Hello, the assignment brief is attached. Reply with a repository link.',rubric:[{title:'Correctness',weight:50,description:'Meets the brief'},{title:'Code quality',weight:50,description:'Readable'}]};
  const created=await request('employer','POST','/api/employer/positions',{title:'Assignment Engineer',description:'Build reliable assignment pipelines.',location:'Remote'});const pid=created.json().id;
  expect((await call('employer','PUT',`/api/employer/positions/${pid}/assignment`,{...configuration,durationDays:0})).statusCode).toBe(400);
  const saved=await call('employer','PUT',`/api/employer/positions/${pid}/assignment`,configuration);expect(saved.statusCode).toBe(200);expect(saved.json().version).toBe(2);
  await request('employer','POST',`/api/employer/positions/${pid}/publish`,{});
  expect((await call('employer','PUT',`/api/employer/positions/${pid}/assignment`,configuration)).statusCode).toBe(200);
  const applied=await request('candidate','POST',`/api/positions/${pid}/apply`,{});expect(applied.statusCode).toBe(201);const aid=applied.json().id;
  const version=(await db.query('SELECT pipeline_version FROM applications WHERE id=$1',[aid])).rows[0].pipeline_version;
  expect((await request('employer','POST',`/api/hiring/applications/${aid}/stage`,{stage:'ASSIGNMENT_SENT',version,reason:'Send take-home'})).statusCode).toBe(200);
  const invitation=(await db.query('SELECT * FROM assignment_invitations WHERE application_id=$1',[aid])).rows[0];
  expect(invitation.subject).toBe('Your take-home assignment');expect(invitation.body).toBe(configuration.emailBody);expect(invitation.config_version).toBe(2);
  const sent=(await db.query('SELECT pipeline_stage,assignment_due_at FROM applications WHERE id=$1',[aid])).rows[0];
  expect(sent.pipeline_stage).toBe('ASSIGNMENT_SENT');
  const days=(new Date(sent.assignment_due_at).getTime()-new Date(invitation.due_at).getTime())/86400000;expect(days).toBe(0);
  const lead=(new Date(sent.assignment_due_at).getTime()-Date.now())/86400000;expect(lead).toBeGreaterThan(4.9);expect(lead).toBeLessThan(5.1);
  const portal=(await request('candidate','GET','/api/applications')).json().find((a:any)=>a.id===aid);
  expect(portal.status).toBe('ASSESSMENT');expect(portal.assignment.body).toBe(configuration.emailBody);expect(new Date(portal.assignment.due_at).getTime()).toBe(new Date(sent.assignment_due_at).getTime());
  expect((await call('candidate','PUT',`/api/applications/${aid}/submission`,{submissionUrl:'not-a-url'})).statusCode).toBe(400);
  expect((await call('candidate','PUT',`/api/applications/${aid}/submission`,{submissionUrl:'https://github.com/example/take-home'})).statusCode).toBe(200);
  expect((await call('candidate','PUT',`/api/applications/${aid}/submission`,{submissionUrl:'https://github.com/example/again'})).statusCode).toBe(409);
  expect((await call('employer','PUT',`/api/employer/applications/${aid}/assignment-score`,{scores:[{title:'Correctness',score:8}]})).statusCode).toBe(400);
  expect((await call('employer','PUT',`/api/employer/applications/${aid}/assignment-score`,{scores:[{title:'Correctness',score:8},{title:'Code quality',score:9}],notes:'Solid work'})).statusCode).toBe(200);
  const scored=(await db.query('SELECT pipeline_stage,assignment_score,assignment_submission_url FROM applications WHERE id=$1',[aid])).rows[0];
  expect(scored.pipeline_stage).toBe('INTERVIEW_1');expect(scored.assignment_submission_url).toBe('https://github.com/example/take-home');
  expect(scored.assignment_score.scores).toEqual([{title:'Correctness',score:8},{title:'Code quality',score:9}]);
  const history=(await db.query('SELECT from_stage,to_stage FROM application_stage_history WHERE application_id=$1 ORDER BY created_at',[aid])).rows;
  expect(history.map((h:any)=>h.to_stage)).toEqual(['ASSIGNMENT_SENT','ASSIGNMENT_RECEIVED','INTERVIEW_1']);
 });
 it('refuses the assignment stage without a brief and past the deadline',async()=>{
  const call=(role:string,method:string,url:string,payload?:object)=>app.inject({method:method as any,url,headers:{authorization:`Bearer ${role}`},payload});
  const noBrief=await request('employer','POST','/api/employer/positions',{title:'Unbriefed Engineer',description:'Build reliable systems without a brief.',location:'Remote'});
  await request('employer','POST',`/api/employer/positions/${noBrief.json().id}/publish`,{});
  const appliedNoBrief=await request('candidate','POST',`/api/positions/${noBrief.json().id}/apply`,{});expect(appliedNoBrief.statusCode).toBe(201);
  const noBriefVersion=(await db.query('SELECT pipeline_version FROM applications WHERE id=$1',[appliedNoBrief.json().id])).rows[0].pipeline_version;
  const refused=await request('employer','POST',`/api/hiring/applications/${appliedNoBrief.json().id}/stage`,{stage:'ASSIGNMENT_SENT',version:noBriefVersion,reason:'No brief yet'});
  expect(refused.statusCode).toBe(409);expect(refused.json().error).toContain('Define the assignment brief');
  const late=await request('employer','POST','/api/employer/positions',{title:'Late Engineer',description:'Build reliable systems on a deadline.',location:'Remote'});const lateId=late.json().id;
  const configuration={problemStatement:'Build a small HTTP service that stores bookmarks in Postgres and returns JSON.',durationDays:3,emailSubject:'Your take-home assignment',emailBody:'Hello, the assignment brief is attached. Reply with a repository link.',rubric:[{title:'Correctness',weight:100,description:'Meets the brief'}]};
  await call('employer','PUT',`/api/employer/positions/${lateId}/assignment`,configuration);
  await request('employer','POST',`/api/employer/positions/${lateId}/publish`,{});
  const appliedLate=await request('candidate2','POST',`/api/positions/${lateId}/apply`,{});expect(appliedLate.statusCode).toBe(201);const lateAid=appliedLate.json().id;
  const lateVersion=(await db.query('SELECT pipeline_version FROM applications WHERE id=$1',[lateAid])).rows[0].pipeline_version;
  expect((await request('employer','POST',`/api/hiring/applications/${lateAid}/stage`,{stage:'ASSIGNMENT_SENT',version:lateVersion,reason:'Send take-home'})).statusCode).toBe(200);
  await db.query("UPDATE applications SET assignment_due_at=now()-interval '1 day' WHERE id=$1",[lateAid]);
  const overdue=await call('candidate2','PUT',`/api/applications/${lateAid}/submission`,{submissionUrl:'https://github.com/example/late'});
  expect(overdue.statusCode).toBe(409);expect(overdue.json().error).toContain('deadline has passed');
 });
 it('sends an uploaded PDF brief or a brief link with the assignment email',async()=>{
  const sent:any[]=[];
  const capturing=createApp(db,createAuth({AUTH_MODE:'demo'}),undefined,memoryStore(),{async send(mail:any){sent.push(mail);}} as any);
  const call=(role:string,method:string,url:string,payload?:object)=>capturing.inject({method:method as any,url,headers:{authorization:`Bearer ${role}`},payload});
  const pdf=Buffer.from('%PDF-1.4\n% assignment brief\n');
  const uploaded=await call('employer','POST','/api/employer/assignment-brief',{filename:'brief.pdf',content:pdf.toString('base64')});
  expect(uploaded.statusCode).toBe(201);
  const brief=uploaded.json();
  expect(brief.sizeBytes).toBe(pdf.length);
  expect(brief.objectKey.startsWith('assignment-briefs/')).toBe(true);
  expect((await call('employer','POST','/api/employer/assignment-brief',{filename:'brief.docx',content:pdf.toString('base64')})).statusCode).toBe(400);
  expect((await call('employer','POST','/api/employer/assignment-brief',{filename:'brief.pdf',content:Buffer.from('not a pdf at all').toString('base64')})).statusCode).toBe(400);
  const base={durationDays:4,emailSubject:'Your take-home assignment',emailBody:'Hello, the assignment brief is attached. Reply with a repository link.',rubric:[{title:'Correctness',weight:100,description:'Meets the brief'}]};

  const filePosition=await request('employer','POST','/api/employer/positions',{title:'PDF Brief Engineer',description:'Build a small service from the uploaded brief.',location:'Remote'});
  const fileId=filePosition.json().id;
  expect((await call('employer','PUT',`/api/employer/positions/${fileId}/assignment`,base)).statusCode).toBe(400);
  expect((await call('employer','PUT',`/api/employer/positions/${fileId}/assignment`,{...base,brief:{...brief,objectKey:'assignment-briefs/another-org/x.pdf'}})).statusCode).toBe(400);
  expect((await call('employer','PUT',`/api/employer/positions/${fileId}/assignment`,{...base,brief})).statusCode).toBe(200);
  await request('employer','POST',`/api/employer/positions/${fileId}/publish`,{});
  const fileApp=await request('candidate','POST',`/api/positions/${fileId}/apply`,{});expect(fileApp.statusCode).toBe(201);const fileAid=fileApp.json().id;
  const fileVersion=(await db.query('SELECT pipeline_version FROM applications WHERE id=$1',[fileAid])).rows[0].pipeline_version;
  expect((await call('employer','POST',`/api/hiring/applications/${fileAid}/stage`,{stage:'ASSIGNMENT_SENT',version:fileVersion,reason:'Send brief'})).statusCode).toBe(200);
  expect(sent.at(-1).attachment.filename).toBe('brief.pdf');
  expect(sent.at(-1).attachment.contentType).toBe('application/pdf');
  expect(Buffer.compare(sent.at(-1).attachment.content,pdf)).toBe(0);
  expect(sent.at(-1).body).toBe(base.emailBody);
  const downloaded=await call('candidate','GET',`/api/applications/${fileAid}/assignment-brief`);
  expect(downloaded.statusCode).toBe(200);
  expect(downloaded.rawPayload.subarray(0,5).toString()).toBe('%PDF-');
  expect((await request('candidate','GET','/api/applications')).json().find((a:any)=>a.id===fileAid).assignment_brief).toEqual({type:'FILE',filename:'brief.pdf'});

  const linkPosition=await request('employer','POST','/api/employer/positions',{title:'Linked Brief Engineer',description:'Build a small service from the linked brief.',location:'Remote'});
  const linkId=linkPosition.json().id;
  expect((await call('employer','PUT',`/api/employer/positions/${linkId}/assignment`,{...base,brief:{type:'LINK',url:'not-a-url'}})).statusCode).toBe(400);
  expect((await call('employer','PUT',`/api/employer/positions/${linkId}/assignment`,{...base,brief:{type:'LINK',url:'https://example.com/assignment.pdf'}})).statusCode).toBe(200);
  await request('employer','POST',`/api/employer/positions/${linkId}/publish`,{});
  const linkApp=await request('candidate2','POST',`/api/positions/${linkId}/apply`,{});expect(linkApp.statusCode).toBe(201);const linkAid=linkApp.json().id;
  const linkVersion=(await db.query('SELECT pipeline_version FROM applications WHERE id=$1',[linkAid])).rows[0].pipeline_version;
  expect((await call('employer','POST',`/api/hiring/applications/${linkAid}/stage`,{stage:'ASSIGNMENT_SENT',version:linkVersion,reason:'Send link'})).statusCode).toBe(200);
  expect(sent.at(-1).attachment).toBeUndefined();
  expect(sent.at(-1).body).toContain('https://example.com/assignment.pdf');
  expect((await request('candidate2','GET','/api/applications')).json().find((a:any)=>a.id===linkAid).assignment_brief).toEqual({type:'LINK',url:'https://example.com/assignment.pdf'});
  expect((await call('candidate2','GET',`/api/applications/${linkAid}/assignment-brief`)).statusCode).toBe(404);
  await capturing.close();
 });

 it('keeps a per-company assignment library and rejects duplicate names',async()=>{
  const config={brief:{type:'LINK',url:'https://example.com/payments-brief.pdf'},durationDays:4,emailSubject:'Your payments take-home',emailBody:'Hello, the brief is at the link in this email.',rubric:[{title:'Correctness',weight:60,description:'Meets the brief'},{title:'Code quality',weight:40,description:'Readable'}]};
  const created=await request('employer','POST','/api/employer/assignments',{name:'Payments take-home',config});
  expect(created.statusCode).toBe(201);
  const listed=(await request('employer','GET','/api/employer/assignments')).json();
  expect(listed.find((entry:any)=>entry.id===created.json().id)?.config).toEqual(config);
  expect((await request('employer','POST','/api/employer/assignments',{name:'payments take-home',config})).statusCode).toBe(409);
  expect((await request('employer','POST','/api/employer/assignments',{name:'x',config})).statusCode).toBe(400);
  expect((await request('other','GET','/api/employer/assignments')).json().map((entry:any)=>entry.name)).not.toContain('Payments take-home');
 });

});
