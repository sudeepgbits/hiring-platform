import type {FastifyInstance} from 'fastify';
import type {DB} from './db';
import {z} from 'zod';
import {randomUUID as id} from 'node:crypto';
import {columnsFor,nextStage,columnFor} from '../shared/journey';
import {loadJourney} from './journey';
import type {ObjectStore} from './storage';
import {resumeBody} from './resumes';
import {assignmentConfigSchema,type AssignmentConfig} from '../shared/assignment';
import {assignmentDueDate} from '../shared/assignment';
import type {Mailer} from './mailer';
const failure=(statusCode:number,message:string)=>Object.assign(new Error(message),{statusCode});
export function hiringRoutes(app:FastifyInstance,db:DB,user:(req:any)=>Promise<any>,identity:(req:any)=>{sub:string;email:string},storage:ObjectStore,mailer:Mailer){
 async function staff(req:any,tx:DB=db){const u=(await tx.query("SELECT * FROM users WHERE auth_subject=$1 AND status='ACTIVE'",[identity(req).sub])).rows[0];if(!u)throw failure(403,'Active account required');if(u.account_type!=='EMPLOYER')throw failure(403,'Hiring team access required');const active=(await tx.query("SELECT id FROM organization_memberships WHERE user_id=$1 AND status='ACTIVE'",[u.id])).rows.length;if(!active)throw failure(403,'Approved manager account required');return u;}
 async function access(req:any,pid:string,tx:DB=db){
  const u=await staff(req,tx);const p=(await tx.query('SELECT * FROM positions WHERE id=$1',[pid])).rows[0];if(!p)throw failure(404,'Position not found');
  const manager=(await tx.query("SELECT id FROM organization_memberships WHERE user_id=$1 AND organization_id=$2 AND status='ACTIVE'",[u.id,p.organization_id])).rows.length>0;
  const rounds=(await tx.query('SELECT step_id AS round FROM position_step_members WHERE position_id=$1 AND email=$2',[pid,identity(req).email.toLowerCase()])).rows.map((r:any)=>r.round);
  if(!manager&&!rounds.length)throw failure(404,'Position not found');const steps=await loadJourney(tx,pid);return {u,p,manager,rounds,steps,journey:columnsFor(steps)};
 }
 async function applicationAccess(req:any,aid:string,tx:DB=db){const a=(await tx.query('SELECT a.*,u.email AS candidate_email FROM applications a JOIN users u ON u.id=a.candidate_id WHERE a.id=$1',[aid])).rows[0];if(!a)throw failure(404,'Application not found');const permission=await access(req,a.position_id,tx);return {...permission,a};}
 async function audit(tx:DB,req:any,action:string,entity:string,details:any){await tx.query('INSERT INTO audit_events(id,actor_subject,action,entity_id,details) VALUES($1,$2,$3,$4,$5)',[id(),identity(req).sub,action,entity,JSON.stringify(details)]);}
 app.get('/api/hiring/positions',async req=>{
  const u=await staff(req);
  return (await db.query(`SELECT p.*,o.name AS company_name,
   EXISTS(SELECT 1 FROM organization_memberships m WHERE m.organization_id=p.organization_id AND m.user_id=$1 AND m.status='ACTIVE') AS can_manage,
   (SELECT count(*)::integer FROM applications a WHERE a.position_id=p.id AND a.pipeline_stage<>'CLOSED') AS candidate_count,
   (SELECT count(*)::integer FROM applications a WHERE a.position_id=p.id AND a.pipeline_stage='NEEDS_REVIEW') AS review_count
   FROM positions p JOIN organizations o ON o.id=p.organization_id WHERE
   EXISTS(SELECT 1 FROM organization_memberships m WHERE m.organization_id=p.organization_id AND m.user_id=$1 AND m.status='ACTIVE')
   OR EXISTS(SELECT 1 FROM position_step_members t WHERE t.position_id=p.id AND t.email=$2) ORDER BY p.created_at DESC`,[u.id,identity(req).email.toLowerCase()])).rows;
 });
 app.get('/api/hiring/positions/:id',async req=>{
  const pid=z.uuid().parse((req.params as any).id);const {p,manager,rounds,steps,journey}=await access(req,pid);
  const candidates=(await db.query('SELECT id,status,pipeline_stage,pipeline_version,profile_snapshot,submitted_at,eligibility_result FROM applications WHERE position_id=$1 ORDER BY submitted_at DESC',[pid])).rows;
  const team=steps.flatMap(step=>step.members.map(m=>({...m,step_id:step.id,step_title:step.title,step_kind:step.kind,round:journey.find(c=>c.stepId===step.id)?.stage??null})));
  return {position:p,canManage:manager,assignedRounds:rounds,assignedSteps:rounds,candidates,team,steps,journey};
 });
 app.post('/api/hiring/positions/:id/team',async(req,reply)=>{
  const pid=z.uuid().parse((req.params as any).id);
  // A teammate is assigned to one journey step; the legacy `round` token still resolves.
  const input=z.object({email:z.email().transform(v=>v.toLowerCase()),stepId:z.uuid().optional(),round:z.string().trim().max(40).optional()}).parse(req.body);
  const {u,manager,steps,journey}=await access(req,pid);if(!manager)throw failure(403,'Only the hiring manager can assign teammates');
  const legacy:Record<string,string>={ASSIGNMENTS:'ASSIGNMENT_SENT',HR_ROUND:'HR_ROUND',INTERVIEW_1:'INTERVIEW_1',INTERVIEW_2:'INTERVIEW_2',INTERVIEW_3:'INTERVIEW_3'};
  const targetStage=input.stepId?journey.find(c=>c.stepId===input.stepId)?.stage??input.stepId:(input.round?legacy[input.round]??input.round:null);
  const step=steps.find(s=>s.id===input.stepId)??steps.find(s=>journey.some(c=>c.stepId===s.id&&c.stage===targetStage));
  if(!step)throw failure(409,'That step is not part of this hiring journey');
  await db.transaction(async tx=>{const tid=id();await tx.query('INSERT INTO position_step_members(id,position_id,step_id,email,added_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(step_id,email) DO NOTHING',[tid,pid,step.id,input.email,u.id]);await audit(tx,req,'TEAM_MEMBER_ASSIGNED',tid,{positionId:pid,stepId:step.id,email:input.email});});return reply.code(201).send({ok:true,stepId:step.id});
 });
 app.post('/api/hiring/positions/:id/team/:teamId/remove',async req=>{
  const pid=z.uuid().parse((req.params as any).id),tid=z.uuid().parse((req.params as any).teamId);const {manager}=await access(req,pid);if(!manager)throw failure(403,'Only the hiring manager can remove teammates');
  await db.transaction(async tx=>{const deleted=(await tx.query('DELETE FROM position_step_members WHERE id=$1 AND position_id=$2 RETURNING id',[tid,pid])).rows;if(!deleted.length)throw failure(404,'Team assignment not found');await audit(tx,req,'TEAM_MEMBER_REMOVED',tid,{positionId:pid});});return {ok:true};
 });
 app.get('/api/hiring/applications/:id',async req=>{
  const aid=z.uuid().parse((req.params as any).id);const {a,u,manager,rounds}=await applicationAccess(req,aid);
  // Apply privacy in SQL. Neither managers nor administrators receive another author's private notes.
  const notes=(await db.query("SELECT n.id,n.body,n.visibility,n.created_at,n.author_id,u.display_name AS author_name FROM application_notes n JOIN users u ON u.id=n.author_id WHERE n.application_id=$1 AND (n.visibility='TEAM' OR n.author_id=$2) ORDER BY n.created_at DESC",[aid,u.id])).rows;
  const history=(await db.query('SELECT h.*,u.display_name AS actor_name FROM application_stage_history h JOIN users u ON u.id=h.actor_id WHERE application_id=$1 ORDER BY created_at DESC',[aid])).rows;
  const latestProfile=(await db.query('SELECT u.display_name,COALESCE(p.contact_email,u.email) AS email,p.phone,p.resume_id,r.filename AS resume_filename FROM users u JOIN candidate_profiles p ON p.user_id=u.id LEFT JOIN candidate_resumes r ON r.id=p.resume_id AND r.candidate_id=u.id WHERE u.id=$1',[a.candidate_id])).rows[0]??null;
  const submittedResume=a.profile_snapshot.resume_id?(await db.query('SELECT filename FROM candidate_resumes WHERE id=$1 AND candidate_id=$2',[a.profile_snapshot.resume_id,a.candidate_id])).rows[0]??null:null;
  return {application:a,latestProfile,submittedResume,notes,history,canManage:manager,assignedRounds:rounds};
 });
 app.post('/api/hiring/applications/:id/notes',async(req,reply)=>{
  const aid=z.uuid().parse((req.params as any).id);const input=z.object({visibility:z.enum(['TEAM','PRIVATE']),body:z.string().trim().min(1).max(10000)}).parse(req.body);
  await db.transaction(async tx=>{const {u}=await applicationAccess(req,aid,tx);const nid=id();await tx.query('INSERT INTO application_notes(id,application_id,author_id,visibility,body) VALUES($1,$2,$3,$4,$5)',[nid,aid,u.id,input.visibility,input.body]);await audit(tx,req,'NOTE_ADDED',nid,{applicationId:aid,visibility:input.visibility});});return reply.code(201).send({ok:true});
 });
 app.post('/api/hiring/applications/:id/stage',async req=>{
  const aid=z.uuid().parse((req.params as any).id);const input=z.object({stage:z.string().trim().min(3).max(40),version:z.number().int().positive(),reason:z.string().trim().min(3).max(1000)}).parse(req.body);
  let outgoing:Parameters<Mailer['send']>[0]|null=null;
  await db.transaction(async tx=>{
   const {a,u,manager,rounds,steps,journey}=await applicationAccess(req,aid,tx);
   if(a.pipeline_version!==input.version)throw failure(409,'Candidate stage changed. Refresh before moving again.');
   const column=columnFor(steps,a.pipeline_stage);
   const target=journey.find(c=>c.stage===input.stage);
   if(!target&&input.stage!=='CLOSED'&&input.stage!=='HIRED')throw failure(409,'That stage is not part of this position hiring journey. Edit the journey first.');
   if((input.stage==='CLOSED'||input.stage==='HIRED')&&!manager)throw failure(403,'Only the hiring manager can hire or reject a candidate');
   if(!manager){
    const owns=column?rounds.includes(column.stepId):rounds.includes(steps[0]?.id);
    const allowed=column?nextStage(steps,a.pipeline_stage)===input.stage:journey[0]?.stage===input.stage;
    if(!owns||!allowed)throw failure(403,'You can advance candidates only through the step you are assigned to');
   }
   if(a.pipeline_stage===input.stage)throw failure(409,'Candidate is already in that stage');
   const status=input.stage==='CLOSED'?'REJECTED':input.stage==='HIRED'?'HIRED':'IN_PIPELINE';
   const updated=await tx.query('UPDATE applications SET pipeline_stage=$1,pipeline_version=pipeline_version+1,status=$2 WHERE id=$3 AND pipeline_version=$4 RETURNING id',[input.stage,status,aid,input.version]);
   if(!updated.rows.length)throw failure(409,'Candidate stage changed. Refresh before moving again.');
   await tx.query('INSERT INTO application_stage_history(id,application_id,actor_id,from_stage,to_stage,reason) VALUES($1,$2,$3,$4,$5,$6)',[id(),aid,u.id,a.pipeline_stage,input.stage,input.reason]);
   await audit(tx,req,'PIPELINE_STAGE_CHANGED',aid,{from:a.pipeline_stage,to:input.stage,reason:input.reason});
   // Moving a candidate into the assignment stage sends the covering email with the brief attached.
   if(target?.kind==='ASSIGNMENT'&&target.state==='SENT'){
    const position=(await tx.query('SELECT * FROM positions WHERE id=$1',[a.position_id])).rows[0];
    const config=steps.find(s=>s.id===target.stepId)?.assignment??null;
    if(!config)throw failure(409,'Define the assignment brief for this position before moving candidates into the assignment stage');
    const dueAt=assignmentDueDate(new Date(),config.durationDays);
    const invited=await tx.query('INSERT INTO assignment_invitations(id,application_id,position_id,sent_by,sent_to,subject,body,due_at,config_version,stage) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (application_id,stage) DO NOTHING RETURNING id',
     [id(),aid,a.position_id,u.id,a.candidate_email,config.emailSubject,config.emailBody,dueAt,position.assignment_config_version,input.stage]);
    await tx.query('UPDATE applications SET assignment_due_at=$1, assignment_sent_at=COALESCE(assignment_sent_at,now()) WHERE id=$2',[dueAt,aid]);
    if(invited.rows.length){
     if(config.brief?.type==='LINK')outgoing={to:a.candidate_email,subject:config.emailSubject,body:`${config.emailBody}\n\nAssignment brief: ${config.brief.url}`};
     else if(config.brief?.type==='FILE'){
      const bytes=await storage.get(config.brief.objectKey);
      if(!bytes)throw failure(409,'The uploaded assignment brief is missing. Upload it again before sending.');
      outgoing={to:a.candidate_email,subject:config.emailSubject,body:config.emailBody,attachment:{filename:config.brief.filename,content:bytes,contentType:'application/pdf'}};
     }
     else outgoing={to:a.candidate_email,subject:config.emailSubject,body:config.emailBody,attachment:{filename:config.attachmentName??'assignment.txt',content:Buffer.from(config.problemStatement??'','utf8'),contentType:'text/plain'}};
    }
   }
  });
  // Sent only after the stage change committed, so a failed move never emails the candidate.
  if(outgoing)await mailer.send(outgoing).then(()=>{},e=>console.error('Assignment email failed:',e));
  return {ok:true};
 });
 app.get('/api/hiring/applications/:id/resume',async(req,reply)=>{
  const aid=z.uuid().parse((req.params as any).id);const {a}=await applicationAccess(req,aid);const source=z.enum(['submitted','latest']).default('submitted').parse((req.query as any).source);
  const rid=source==='submitted'?a.profile_snapshot.resume_id:(await db.query('SELECT resume_id FROM candidate_profiles WHERE user_id=$1',[a.candidate_id])).rows[0]?.resume_id;
  if(!rid)throw failure(404,source==='submitted'?'No resume was attached when this application was submitted':'The candidate has not uploaded a resume');
  const resume=(await db.query('SELECT object_key,content_base64 FROM candidate_resumes WHERE id=$1 AND candidate_id=$2',[rid,a.candidate_id])).rows[0];if(!resume)throw failure(404,'Resume not found');
  const bytes=await resumeBody(storage,resume);if(!bytes)throw failure(404,'Resume not found');
  return reply.header('Content-Type','application/pdf').header('Content-Disposition','attachment; filename=resume.pdf').header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').send(bytes);
 });
}
