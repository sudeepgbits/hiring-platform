import Fastify from 'fastify';
import { hiringRoutes } from './hiring';
import { randomUUID as id } from 'node:crypto';
import { z } from 'zod';
import { eligibilitySchema,evaluateEligibility,publicQuestions } from '../shared/eligibility.js';
import type { DB } from './db.js';
import type { Auth, Identity } from './auth.js';
import { objectStore,type ObjectStore } from './storage.js';
import { resumeObjectKey,resumeDigest,resumeBody } from './resumes.js';
import { createMailer } from './mailer.js';
import { assignmentConfigSchema } from '../shared/assignment.js';
import { defaultJourney,journeyInputSchema,columnsFor,nextStage } from '../shared/journey.js';
import { loadJourney,saveJourney,assignmentConfigForStage } from './journey.js';
const phoneSchema=z.string().trim().regex(/^[+\d ()-]{7,25}$/, 'Enter a valid phone number');
const error=(statusCode:number,message:string)=>Object.assign(new Error(message),{statusCode});
export function createApp(db:DB,authenticate:Auth,authConfig={mode:process.env.AUTH_MODE??'demo',region:process.env.AWS_REGION??'ap-south-1',clientId:process.env.COGNITO_CLIENT_ID,configured:!!process.env.COGNITO_CLIENT_ID},storage:ObjectStore=objectStore(process.env),mailer:ReturnType<typeof createMailer>=createMailer(process.env)){
 const app=Fastify({logger:false,bodyLimit:128*1024});
 const identities=new WeakMap<object,Identity>();
 app.addHook('onRequest',async(req)=>{
  if(req.url==='/api/health'||req.url==='/api/auth/config')return;
  try{identities.set(req,await authenticate(req.headers.authorization));}catch{throw error(401,'Sign in to continue');}
  const existing=(await db.query('SELECT status FROM users WHERE auth_subject=$1',[identities.get(req)!.sub])).rows[0];
  if(existing?.status==='SUSPENDED')throw error(403,'Account is suspended');
 });
 app.setErrorHandler((err,req,reply)=>{
  if(err instanceof z.ZodError)return reply.code(400).send({error:'Invalid input',issues:err.issues});
  const e=err as Error & {statusCode?:number;code?:string;constraint?:string};
  if(e.code==='23505'){const message=e.constraint==='users_auth_subject_key'?'Your account profile already exists. Refresh the page to continue.':e.constraint==='applications_position_id_candidate_id_key'?'You have already applied for this position.':e.constraint==='position_team_members_position_id_email_round_key'?'This teammate is already assigned to this round.':e.constraint==='assignments_org_name'?'An assignment with that name already exists.':'This record already exists';return reply.code(409).send({error:message});}
  if(!e.statusCode||e.statusCode>=500)req.log.error(err);
  return reply.code(e.statusCode??500).send({error:e.statusCode?e.message:'Unexpected server error'});
 });
 const identity=(req:object)=>identities.get(req)!;
 const admin=(req:object)=>{const i=identity(req);if(!i.groups.some(g=>['OWNER','ADMIN'].includes(g)))throw error(403,'Administrator access required');return i;};
 const user=async(req:object)=>{
  const u=(await db.query('SELECT * FROM users WHERE auth_subject=$1',[identity(req).sub])).rows[0];
  if(!u)throw error(409,'Complete your profile first');
  if(u.status!=='ACTIVE')throw error(403,'Account is suspended');return u;
 };
 const member=async(req:object)=>{
  const u=await user(req);
  const m=(await db.query("SELECT * FROM organization_memberships WHERE user_id=$1 AND status='ACTIVE'",[u.id])).rows[0];
  if(!m)throw error(403,'Approved employer membership required');return {u,m};
 };
 const audit=async(tx:DB,req:object,action:string,entity:string,details:unknown={})=>{
  await tx.query('INSERT INTO audit_events(id,actor_subject,action,entity_id,details) VALUES($1,$2,$3,$4,$5)',[id(),identity(req).sub,action,entity,JSON.stringify(details)]);
 };
 app.post('/api/candidate/profile',async req=>{
  const u=await user(req);if(u.account_type!=='CANDIDATE')throw error(403,'Candidate account required');
  const input=z.object({displayName:z.string().trim().min(2).max(100),email:z.email(),phone:phoneSchema}).parse(req.body);
  await db.transaction(async tx=>{
   await tx.query('UPDATE users SET display_name=$1 WHERE id=$2',[input.displayName,u.id]);
   await tx.query('UPDATE candidate_profiles SET contact_email=$1,phone=$2,updated_at=now() WHERE user_id=$3',[input.email,input.phone,u.id]);
   await audit(tx,req,'PROFILE_UPDATED',u.id);
  });return {ok:true};
 });
 app.post('/api/candidate/resume',{bodyLimit:8*1024*1024},async(req,reply)=>{
  const u=await user(req);if(u.account_type!=='CANDIDATE')throw error(403,'Candidate account required');
  const input=z.object({filename:z.string().min(1).max(200).regex(/\.pdf$/i),content:z.string().max(6990508).regex(/^[A-Za-z0-9+/]*={0,2}$/)}).parse(req.body);
  const bytes=Buffer.from(input.content,'base64');
  if(bytes.length>5242880||bytes.length<5||bytes.subarray(0,5).toString()!=='%PDF-')throw error(400,'Upload a PDF resume up to 5 MB');
  const rid=id();const objectKey=resumeObjectKey(u.id,rid);
  await storage.put(objectKey,bytes,'application/pdf');
  try{
   await db.transaction(async tx=>{
    await tx.query('INSERT INTO candidate_resumes(id,candidate_id,filename,object_key,sha256,size_bytes) VALUES($1,$2,$3,$4,$5,$6)',[rid,u.id,input.filename,objectKey,resumeDigest(bytes),bytes.length]);
    await tx.query('UPDATE candidate_profiles SET resume_id=$1,updated_at=now() WHERE user_id=$2',[rid,u.id]);
    await audit(tx,req,'RESUME_UPLOADED',rid);
   });
  }catch(e){await storage.delete(objectKey);throw e;}
  return reply.code(201).send({id:rid,filename:input.filename});
 });
 app.get('/api/candidate/resume/:id',async(req,reply)=>{
  const u=await user(req);const rid=z.uuid().parse((req.params as any).id);
  const resume=(await db.query('SELECT object_key,content_base64 FROM candidate_resumes WHERE id=$1 AND candidate_id=$2',[rid,u.id])).rows[0];
  if(!resume)throw error(404,'Resume not found');
  const bytes=await resumeBody(storage,resume);
  if(!bytes)throw error(404,'Resume not found');
  return reply.header('Content-Type','application/pdf').header('Content-Disposition',"attachment; filename=resume.pdf").header('X-Content-Type-Options','nosniff').header('Cache-Control','no-store').send(bytes);
 });
 app.get('/api/auth/config',async()=>authConfig);
 app.get('/api/health' ,async()=>({ok:true}));
 app.get('/api/me',async req=>{
  const i=identity(req);const u=(await db.query('SELECT * FROM users WHERE auth_subject=$1',[i.sub])).rows[0]??null;
  return {identity:i,user:u,profile:u?(await db.query('SELECT p.*,r.filename AS resume_filename FROM candidate_profiles p LEFT JOIN candidate_resumes r ON r.id=p.resume_id WHERE p.user_id=$1',[u.id])).rows[0]??null:null,memberships:u?(await db.query('SELECT m.*,o.name FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=$1',[u.id])).rows:[]};
 });
 app.post('/api/onboarding',async(req,reply)=>{
  const input=z.object({displayName:z.string().trim().min(2).max(100),accountType:z.enum(['CANDIDATE','EMPLOYER']),companyName:z.string().trim().min(2).max(200).optional(),website:z.url().optional(),designation:z.string().trim().min(2).max(100).optional()}).parse(req.body);
  const i=identity(req);if(!i.email)throw error(409,'Verified email is unavailable');
  if(input.accountType==='EMPLOYER'&&(!input.companyName||!input.website||!input.designation))throw error(400,'Company details are required');
  await db.transaction(async tx=>{
   const uid=id();await tx.query('INSERT INTO users(id,auth_subject,email,display_name,account_type) VALUES($1,$2,$3,$4,$5)',[uid,i.sub,i.email,input.displayName,input.accountType]);
   if(input.accountType==='CANDIDATE')await tx.query('INSERT INTO candidate_profiles(user_id) VALUES($1)',[uid]);
   else{
    const org=id(),approval=id();
    await tx.query('INSERT INTO organizations(id,name,website) VALUES($1,$2,$3)',[org,input.companyName,input.website]);
    await tx.query("INSERT INTO organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'PENDING')",[id(),org,uid]);
    await tx.query('INSERT INTO employer_approval_requests(id,organization_id,user_id,designation) VALUES($1,$2,$3,$4)',[approval,org,uid,input.designation]);
    await tx.query('INSERT INTO outbox_events(id,event_type,aggregate_id,payload) VALUES($1,$2,$3,$4)',[id(),'EMPLOYER_APPROVAL_REQUESTED',approval,JSON.stringify({organizationId:org})]);
   }
   await audit(tx,req,'ACCOUNT_ONBOARDED',uid,{accountType:input.accountType});
  });return reply.code(201).send({ok:true});
 });
 app.get('/api/admin/approvals',async req=>{admin(req);return (await db.query('SELECT a.*,o.name AS company_name,u.email,u.display_name FROM employer_approval_requests a JOIN organizations o ON o.id=a.organization_id JOIN users u ON u.id=a.user_id ORDER BY a.submitted_at DESC')).rows;});
 app.post('/api/admin/approvals/:id/decision',async req=>{
  const i=admin(req);const approvalId=z.uuid().parse((req.params as any).id);
  const input=z.object({decision:z.enum(['APPROVED','REJECTED']),reason:z.string().trim().min(3).max(1000)}).parse(req.body);
  await db.transaction(async tx=>{
   const a=(await tx.query("UPDATE employer_approval_requests SET status=$1,reviewed_at=now(),reviewed_by=$2,decision_reason=$3 WHERE id=$4 AND status='PENDING' RETURNING *",[input.decision,i.sub,input.reason,approvalId])).rows[0];
   if(!a)throw error(409,'Approval is missing or already decided');
   await tx.query('UPDATE organization_memberships SET status=$1 WHERE organization_id=$2 AND user_id=$3',[input.decision==='APPROVED'?'ACTIVE':'REJECTED',a.organization_id,a.user_id]);
   await audit(tx,req,'EMPLOYER_'+input.decision,approvalId,{reason:input.reason});
   await tx.query('INSERT INTO outbox_events(id,event_type,aggregate_id,payload) VALUES($1,$2,$3,$4)',[id(),'EMPLOYER_DECISION',approvalId,JSON.stringify(input)]);
  });return {ok:true};
 });
 app.get('/api/positions',async()=> (await db.query("SELECT p.id,p.title,p.description,p.location,p.compensation_amount,p.compensation_period,p.currency,p.equity_percentage,p.skills,p.eligibility_config,p.eligibility_version,o.name AS company_name FROM positions p JOIN organizations o ON o.id=p.organization_id WHERE p.status='PUBLISHED' ORDER BY p.created_at DESC")).rows.map(({eligibility_config,...position})=>({...position,eligibility_questions:publicQuestions(eligibilitySchema.parse(eligibility_config))})));
 app.get('/api/employer/positions',async req=>{const {m}=await member(req);return (await db.query('SELECT * FROM positions WHERE organization_id=$1 ORDER BY created_at DESC',[m.organization_id])).rows;});
 app.post('/api/employer/positions',async(req,reply)=>{
  const {u,m}=await member(req);const input=z.object({title:z.string().trim().min(3).max(200),description:z.string().trim().min(20).max(20000),location:z.string().trim().min(2).max(200),compensationAmount:z.number().finite().min(0).max(999999999999).nullable().optional(),compensationPeriod:z.enum(['YEARLY','MONTHLY']).default('YEARLY'),currency:z.enum(['INR','USD','EUR','GBP']).default('INR'),equityPercentage:z.number().finite().min(0).max(100).nullable().optional(),skills:z.array(z.string().trim().min(1).max(80)).max(50).default([]),journey:journeyInputSchema.optional()}).parse(req.body);const pid=id();
  await db.transaction(async tx=>{await tx.query("INSERT INTO positions(id,organization_id,title,description,location,status,created_by,compensation_amount,compensation_period,currency,equity_percentage,skills) VALUES($1,$2,$3,$4,$5,'DRAFT',$6,$7,$8,$9,$10,$11)",[pid,m.organization_id,input.title,input.description,input.location,u.id,input.compensationAmount??null,input.compensationPeriod,input.currency,input.equityPercentage??null,JSON.stringify([...new Set(input.skills)])]);await saveJourney(tx,pid,input.journey??defaultJourney(),u.id);await audit(tx,req,'POSITION_CREATED',pid);});
  return reply.code(201).send({id:pid,journey:columnsFor(await loadJourney(db,pid))});
 });
 app.put('/api/employer/positions/:id',async req=>{
  const {u,m}=await member(req);const pid=z.uuid().parse((req.params as any).id);
  const input=z.object({title:z.string().trim().min(3).max(200),description:z.string().trim().min(20).max(20000),location:z.string().trim().min(2).max(200),compensationAmount:z.number().finite().min(0).max(999999999999).nullable().optional(),compensationPeriod:z.enum(['YEARLY','MONTHLY']),currency:z.enum(['INR','USD','EUR','GBP']),equityPercentage:z.number().finite().min(0).max(100).nullable().optional(),skills:z.array(z.string().trim().min(1).max(80)).max(50),journey:journeyInputSchema.optional()}).partial().parse(req.body);
  await db.transaction(async tx=>{
   const p=(await tx.query('SELECT * FROM positions WHERE id=$1 AND organization_id=$2 FOR UPDATE',[pid,m.organization_id])).rows[0];
   if(!p)throw error(404,'Position not found');
   await tx.query('UPDATE positions SET title=$1,description=$2,location=$3,compensation_amount=$4,compensation_period=$5,currency=$6,equity_percentage=$7,skills=$8,updated_at=now() WHERE id=$9',[
    input.title??p.title,input.description??p.description,input.location??p.location,
    input.compensationAmount===undefined?p.compensation_amount:input.compensationAmount,
    input.compensationPeriod??p.compensation_period,input.currency??p.currency,
    input.equityPercentage===undefined?p.equity_percentage:input.equityPercentage,
    JSON.stringify([...new Set(input.skills??p.skills)]),pid]);
   if(input.journey)await saveJourney(tx,pid,input.journey,u.id);
   await audit(tx,req,'POSITION_UPDATED',pid,{fields:Object.keys(input)});
  });
  return {ok:true,journey:columnsFor(await loadJourney(db,pid))};
 });
 app.put('/api/employer/positions/:id/journey',async req=>{
  const {u,m}=await member(req);const pid=z.uuid().parse((req.params as any).id);
  const input=z.object({steps:journeyInputSchema}).parse(req.body);
  const journey=await db.transaction(async tx=>{
   const p=(await tx.query('SELECT id FROM positions WHERE id=$1 AND organization_id=$2 FOR UPDATE',[pid,m.organization_id])).rows[0];
   if(!p)throw error(404,'Position not found');
   const saved=await saveJourney(tx,pid,input.steps,u.id);
   await audit(tx,req,'JOURNEY_UPDATED',pid,{steps:saved.map(s=>s.title)});
   return saved;
  });
  return {ok:true,steps:journey,journey:columnsFor(journey)};
 });
 app.get('/api/employer/team',async req=>{
  const {m}=await member(req);
  return (await db.query("SELECT u.email,u.display_name,m.role FROM organization_memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.status='ACTIVE' AND u.status='ACTIVE' ORDER BY u.display_name",[m.organization_id])).rows;
 });
 app.post('/api/employer/assignment-brief',{bodyLimit:8*1024*1024},async(req,reply)=>{
  const {m}=await member(req);
  const input=z.object({filename:z.string().trim().min(1).max(200),content:z.string().max(7000000)}).parse(req.body);
  if(!/\.pdf$/i.test(input.filename))throw error(400,'Upload the assignment brief as a PDF');
  const bytes=Buffer.from(input.content,'base64');
  if(bytes.length>5242880||bytes.length<5||bytes.subarray(0,5).toString()!=='%PDF-')throw error(400,'Upload the assignment brief as a PDF up to 5 MB');
  const objectKey=`assignment-briefs/${m.organization_id}/${id()}.pdf`;
  await storage.put(objectKey,bytes,'application/pdf');
  await audit(db,req,'ASSIGNMENT_BRIEF_UPLOADED',m.organization_id,{objectKey,sizeBytes:bytes.length});
  return reply.code(201).send({type:'FILE',objectKey,filename:input.filename,sizeBytes:bytes.length});
 });
 app.get('/api/employer/assignments',async req=>{
  const {m}=await member(req);
  return (await db.query('SELECT id,name,config,created_at,updated_at FROM assignments WHERE organization_id=$1 ORDER BY lower(name)',[m.organization_id])).rows;
 });
 app.post('/api/employer/assignments',async(req,reply)=>{
  const {u,m}=await member(req);
  const input=z.object({name:z.string().trim().min(3).max(120),config:assignmentConfigSchema}).parse(req.body);
  if(input.config.brief?.type==='FILE'&&!input.config.brief.objectKey.startsWith(`assignment-briefs/${m.organization_id}/`))throw error(400,'Upload the assignment brief before saving');
  const aid=id();
  await db.query('INSERT INTO assignments(id,organization_id,name,config,created_by) VALUES($1,$2,$3,$4,$5)',[aid,m.organization_id,input.name,JSON.stringify(input.config),u.id]);
  await audit(db,req,'ASSIGNMENT_LIBRARY_CREATED',aid,{name:input.name});
  return reply.code(201).send({id:aid,name:input.name,config:input.config});
 });
 app.put('/api/employer/positions/:id/assignment',async req=>{
  const {u,m}=await member(req);const pid=z.uuid().parse((req.params as any).id);
  const input=assignmentConfigSchema.parse(req.body);
  if(input.brief?.type==='FILE'&&!input.brief.objectKey.startsWith(`assignment-briefs/${m.organization_id}/`))throw error(400,'Upload the assignment brief before saving');
  await db.transaction(async tx=>{
   const p=(await tx.query('SELECT * FROM positions WHERE id=$1 AND organization_id=$2 FOR UPDATE',[pid,m.organization_id])).rows[0];
   if(!p)throw error(404,'Position not found');
   const journey=await loadJourney(tx,pid);
   const steps:any[]=journey.map(s=>({id:s.id,kind:s.kind,title:s.title,members:s.members.map(x=>x.email),assignment:s.assignment}));
   const first=steps.find(s=>s.kind==='ASSIGNMENT');
   if(first)first.assignment=input;
   else steps.splice(1,0,{kind:'ASSIGNMENT',title:'Assignment',members:[],assignment:input});
   await saveJourney(tx,pid,steps as any,u.id);
   await audit(tx,req,'ASSIGNMENT_CONFIGURED',pid);
  });
  const p=(await db.query('SELECT assignment_config_version FROM positions WHERE id=$1',[pid])).rows[0];
  return {version:p.assignment_config_version};
 });
 app.put('/api/employer/applications/:id/assignment-score',async req=>{
  const aid=z.uuid().parse((req.params as any).id);
  const input=z.object({scores:z.array(z.object({title:z.string(),score:z.number().int().min(0).max(10)})).min(1),notes:z.string().trim().max(4000).default('')}).parse(req.body);
  const u=await user(req);
  const a=(await db.query('SELECT a.*,p.organization_id,p.assignment_config,p.id AS position_id FROM applications a JOIN positions p ON p.id=a.position_id WHERE a.id=$1',[aid])).rows[0];
  if(!a)throw error(404,'Application not found');
  const membership=(await db.query("SELECT role FROM organization_memberships WHERE organization_id=$1 AND user_id=$2 AND status='ACTIVE'",[a.organization_id,u.id])).rows[0];
  if(!membership)throw error(403,'Hiring manager access required');
  if(!/^ASSIGNMENT(_\d+)?_RECEIVED$/.test(a.pipeline_stage))throw error(409,'Score the submission after the candidate submits the assignment');
  const config=assignmentConfigSchema.parse((await assignmentConfigForStage(db,a.position_id,a.pipeline_stage))??a.assignment_config);
  const journey=await loadJourney(db,a.position_id);
  const next=nextStage(journey,a.pipeline_stage);
  if(!next)throw error(409,'Add the step that follows the assignment before scoring it');
  const rubricTitles=config.rubric.map(c=>c.title);
  if(input.scores.length!==rubricTitles.length||input.scores.some(s=>!rubricTitles.includes(s.title)))throw error(400,`Score every rubric criterion exactly once: ${rubricTitles.join(', ')}`);
  const scores=rubricTitles.map(title=>({title,score:input.scores.find(s=>s.title===title)!.score}));
  await db.transaction(async tx=>{
   const updated=await tx.query("UPDATE applications SET assignment_score=$1, pipeline_stage=$3, pipeline_version=pipeline_version+1 WHERE id=$2 AND pipeline_stage=$4 RETURNING id",[JSON.stringify({...input,scores}),aid,next,a.pipeline_stage]);
   if(!updated.rows.length)throw error(409,'Candidate stage changed. Refresh before scoring again.');
   await tx.query('INSERT INTO application_stage_history(id,application_id,actor_id,from_stage,to_stage,reason) VALUES($1,$2,$3,$4,$5,$6)',[id(),aid,u.id,a.pipeline_stage,next,'Assignment scored']);
   await audit(tx,req,'ASSIGNMENT_SCORED',aid,{scores});
  });
  return {ok:true};
 });
 app.post('/api/employer/positions/:id/eligibility',async req=>{
  const {m}=await member(req);const pid=z.uuid().parse((req.params as any).id);
  const input=z.object({version:z.number().int().positive(),configuration:eligibilitySchema}).parse(req.body);
  await db.transaction(async tx=>{
   const p=(await tx.query('SELECT * FROM positions WHERE id=$1 AND organization_id=$2 FOR UPDATE',[pid,m.organization_id])).rows[0];
   if(!p)throw error(404,'Position not found');
   if(p.eligibility_version!==input.version)throw error(409,'Screening rules changed. Refresh and try again.');
   await tx.query('UPDATE positions SET eligibility_config=$1,eligibility_version=eligibility_version+1 WHERE id=$2',[JSON.stringify(input.configuration),pid]);
   await audit(tx,req,'ELIGIBILITY_CONFIGURED',pid,{version:input.version+1,questionCount:input.configuration.questions.length,failureAction:input.configuration.failureAction});
  });return {ok:true};
 });
 app.post('/api/employer/applications/:id/eligibility-decision',async req=>{
  const {m}=await member(req);const aid=z.uuid().parse((req.params as any).id);
  const input=z.object({decision:z.enum(['ELIGIBILITY_PASS','REJECTED']),reason:z.string().trim().min(5).max(1000)}).parse(req.body);
  await db.transaction(async tx=>{
   const a=(await tx.query('SELECT a.* FROM applications a JOIN positions p ON p.id=a.position_id WHERE a.id=$1 AND p.organization_id=$2 FOR UPDATE OF a',[aid,m.organization_id])).rows[0];
   if(!a)throw error(404,'Application not found');
   if(!a.eligibility_result||!['ELIGIBILITY_REVIEW','ELIGIBILITY_PASS','REJECTED'].includes(a.status))throw error(409,'Application is not at an eligibility gate');
   if(a.status===input.decision)throw error(409,'Application already has this decision');
   await tx.query("UPDATE applications SET status=$1,pipeline_stage=$2,pipeline_version=pipeline_version+1 WHERE id=$3",[input.decision,input.decision==='REJECTED'?'CLOSED':'NEEDS_REVIEW',aid]);
   await audit(tx,req,'ELIGIBILITY_OVERRIDDEN',aid,{from:a.status,to:input.decision,reason:input.reason});
   await tx.query('INSERT INTO outbox_events(id,event_type,aggregate_id,payload) VALUES($1,$2,$3,$4)',[id(),'ELIGIBILITY_DECIDED',aid,JSON.stringify({status:input.decision})]);
  });return {ok:true};
 });
 app.post('/api/employer/positions/:id/publish' ,async req=>{
  const {m}=await member(req);const pid=z.uuid().parse((req.params as any).id);
  await db.transaction(async tx=>{const result=await tx.query("UPDATE positions SET status='PUBLISHED' WHERE id=$1 AND organization_id=$2 AND status='DRAFT' RETURNING id",[pid,m.organization_id]);if(!result.rows.length)throw error(404,'Draft position not found');await audit(tx,req,'POSITION_PUBLISHED',pid);});return {ok:true};
 });
 app.post('/api/positions/:id/apply',async(req,reply)=>{
  const u=await user(req);if(u.account_type!=='CANDIDATE')throw error(403,'Candidate account required');const pid=z.uuid().parse((req.params as any).id);const aid=id();let submittedId=aid,alreadyApplied=false;
  const input=z.object({answers:z.record(z.string(),z.unknown()).default({}),eligibilityVersion:z.number().int().positive().optional()}).parse(req.body??{});
  await db.transaction(async tx=>{
   const p=(await tx.query("SELECT * FROM positions WHERE id=$1 AND status='PUBLISHED' FOR UPDATE",[pid])).rows[0];if(!p)throw error(404,'Open position not found');
   const existing=(await tx.query('SELECT id FROM applications WHERE position_id=$1 AND candidate_id=$2',[pid,u.id])).rows[0];
   if(existing){submittedId=existing.id;alreadyApplied=true;return;}
   if(input.eligibilityVersion!==undefined&&input.eligibilityVersion!==p.eligibility_version)throw error(409,'Screening questions changed. Refresh the position.');
   const configuration=eligibilitySchema.parse(p.eligibility_config);
   let result;try{result=evaluateEligibility(configuration,input.answers);}catch(e){throw error(400,(e as Error).message);}

   const profile=(await tx.query('SELECT * FROM candidate_profiles WHERE user_id=$1',[u.id])).rows[0];
   await tx.query('INSERT INTO applications(id,position_id,candidate_id,profile_snapshot,position_snapshot,status,eligibility_answers,eligibility_result,eligibility_version,eligibility_config_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[aid,pid,u.id,JSON.stringify({display_name:u.display_name,email:profile.contact_email??u.email,...profile}),JSON.stringify({title:p.title,description:p.description,location:p.location,compensation_amount:p.compensation_amount,compensation_period:p.compensation_period,currency:p.currency,equity_percentage:p.equity_percentage,skills:p.skills}),result.status,JSON.stringify(input.answers),JSON.stringify(result),p.eligibility_version,JSON.stringify(configuration)]);
   if(result.status==='REJECTED')await tx.query("UPDATE applications SET pipeline_stage='CLOSED' WHERE id=$1",[aid]);
   await audit(tx,req,'APPLICATION_SUBMITTED',aid);
   if(configuration.questions.length)await audit(tx,req,'ELIGIBILITY_EVALUATED',aid,{status:result.status,version:p.eligibility_version});
   await tx.query('INSERT INTO outbox_events(id,event_type,aggregate_id,payload) VALUES($1,$2,$3,$4)',[id(),'APPLICATION_SUBMITTED',aid,JSON.stringify({positionId:pid,status:result.status})]);
  });return reply.code(alreadyApplied?200:201).send({id:submittedId,alreadyApplied});
 });
 app.get('/api/applications',async req=>{const u=await user(req);return (await db.query(`SELECT a.id,a.position_id,a.assignment_due_at,a.assignment_submission_url,a.assignment_submitted_at,
  CASE WHEN a.status='REJECTED' THEN 'CLOSED' WHEN a.pipeline_stage='HIRED' THEN 'HIRED' WHEN a.pipeline_stage LIKE 'INTERVIEW%' THEN 'INTERVIEW' WHEN a.pipeline_stage LIKE 'ASSIGNMENT%' THEN 'ASSESSMENT' WHEN a.pipeline_stage IN ('HR_ROUND','SHORTLISTED_FOR_HIRE') THEN 'FINAL_REVIEW' WHEN a.status IN ('ELIGIBILITY_PASS','ELIGIBILITY_REVIEW','IN_PIPELINE') THEN 'UNDER_REVIEW' ELSE 'APPLIED' END AS status,
  a.submitted_at,p.title,o.name AS company_name,
  (SELECT json_build_object('subject',i.subject,'body',i.body,'due_at',i.due_at) FROM assignment_invitations i WHERE i.application_id=a.id) AS assignment,
  CASE WHEN p.assignment_config->'brief' IS NULL THEN NULL WHEN p.assignment_config->'brief'->>'type'='LINK' THEN json_build_object('type','LINK','url',p.assignment_config->'brief'->>'url') ELSE json_build_object('type','FILE','filename',p.assignment_config->'brief'->>'filename') END AS assignment_brief
  FROM applications a JOIN positions p ON p.id=a.position_id JOIN organizations o ON o.id=p.organization_id WHERE a.candidate_id=$1 ORDER BY a.submitted_at DESC`,[u.id])).rows;});
 app.get('/api/applications/:id/assignment-brief',async(req,reply)=>{
  const u=await user(req);const aid=z.uuid().parse((req.params as any).id);
  const row=(await db.query('SELECT a.position_id,a.pipeline_stage,p.assignment_config FROM applications a JOIN positions p ON p.id=a.position_id WHERE a.id=$1 AND a.candidate_id=$2',[aid,u.id])).rows[0];
  if(!row)throw error(404,'Application not found');
  return sendBrief(reply,(await assignmentConfigForStage(db,row.position_id,row.pipeline_stage))??row.assignment_config);
 });
 app.get('/api/employer/positions/:id/assignment-brief',async(req,reply)=>{
  const {m}=await member(req);const pid=z.uuid().parse((req.params as any).id);
  const row=(await db.query('SELECT assignment_config FROM positions WHERE id=$1 AND organization_id=$2',[pid,m.organization_id])).rows[0];
  if(!row)throw error(404,'Position not found');
  return sendBrief(reply,row.assignment_config);
 });
 async function sendBrief(reply:any,raw:unknown){
  const config=raw?assignmentConfigSchema.parse(raw):null;
  if(config?.brief?.type!=='FILE')throw error(404,'This position has no uploaded brief');
  const bytes=await storage.get(config.brief.objectKey);
  if(!bytes)throw error(404,'The brief file is missing');
  return reply.header('Content-Type','application/pdf').header('Content-Disposition','attachment; filename="assignment-brief.pdf"').header('Cache-Control','no-store').header('X-Content-Type-Options','nosniff').send(bytes);
 }
 app.put('/api/applications/:id/submission',async req=>{
  const u=await user(req);if(u.account_type!=='CANDIDATE')throw error(403,'Candidate account required');
  const aid=z.uuid().parse((req.params as any).id);
  const input=z.object({submissionUrl:z.string().trim().url().max(2000)}).parse(req.body);
  const a=(await db.query("SELECT * FROM applications WHERE id=$1 AND candidate_id=$2",[aid,u.id])).rows[0];
  if(!a)throw error(404,'Application not found');
  if(!/^ASSIGNMENT(_\d+)?_SENT$/.test(a.pipeline_stage))throw error(409,'This application is not waiting on an assignment submission');
  if(a.assignment_due_at&&new Date(a.assignment_due_at).getTime()<Date.now())throw error(409,'The assignment deadline has passed. Contact the hiring team.');
  const received=a.pipeline_stage.replace('_SENT','_RECEIVED');
  await db.transaction(async tx=>{
   const updated=await tx.query("UPDATE applications SET assignment_submission_url=$1,assignment_submitted_at=now(),pipeline_stage=$3,pipeline_version=pipeline_version+1 WHERE id=$2 AND pipeline_stage=$4 RETURNING id",[input.submissionUrl,aid,received,a.pipeline_stage]);
   if(!updated.rows.length)throw error(409,'This application is not waiting on an assignment submission');
   await tx.query('INSERT INTO application_stage_history(id,application_id,actor_id,from_stage,to_stage,reason) VALUES($1,$2,$3,$4,$5,$6)',[id(),aid,u.id,a.pipeline_stage,received,'Assignment submitted']);
   await audit(tx,req,'ASSIGNMENT_SUBMITTED',aid,{submissionUrl:input.submissionUrl});
  });
  return {ok:true};
 });
 app.get('/api/employer/applications',async req=>{const {m}=await member(req);return (await db.query('SELECT a.id,a.status,a.submitted_at,a.profile_snapshot,a.eligibility_result,a.eligibility_answers,a.eligibility_version,a.pipeline_stage,a.assignment_due_at,a.assignment_submission_url,a.assignment_submitted_at,a.assignment_score,p.title,p.assignment_config FROM applications a JOIN positions p ON p.id=a.position_id WHERE p.organization_id=$1 ORDER BY a.submitted_at DESC',[m.organization_id])).rows;});
 hiringRoutes(app,db,user,identity,storage,mailer);
 return app;
}
