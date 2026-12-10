import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {database,migrate,type DB} from '../src/server/db';
import {createApp} from '../src/server/app';
import {createAuth} from '../src/server/auth';
import {memoryStore,s3Store} from '../src/server/storage';
import {backfillResumes} from '../src/server/resume-backfill';
import {resumeDigest} from '../src/server/resumes';

const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
let db:DB,app:ReturnType<typeof createApp>,store:ReturnType<typeof memoryStore>,candidateId:string;
const request=(role:string,method:'GET'|'POST',url:string,payload?:object)=>app.inject({method,url,headers:{authorization:`Bearer ${role}`},payload});

beforeAll(async()=>{
 db=await database(process.env.TEST_DATABASE_URL);await migrate(db);
 store=memoryStore();
 app=createApp(db,createAuth({AUTH_MODE:'demo'}),undefined,store);
 await request('candidate','POST','/api/onboarding',{displayName:'Candidate Store',accountType:'CANDIDATE'});
 candidateId=(await db.query("SELECT id FROM users WHERE account_type='CANDIDATE' LIMIT 1")).rows[0].id;
},20000);
afterAll(async()=>{await app.close();await db.close();});

describe.sequential('Resume object storage',()=>{
 it('writes the PDF to the object store and only its key and digest to PostgreSQL',async()=>{
  const uploaded=await request('candidate','POST','/api/candidate/resume',{filename:'cv.pdf',content:pdf.toString('base64')});
  expect(uploaded.statusCode).toBe(201);
  const row=(await db.query('SELECT * FROM candidate_resumes WHERE id=$1',[uploaded.json().id])).rows[0];
  expect(row.content_base64).toBeNull();
  expect(row.object_key).toBe(`${candidateId}/${row.id}.pdf`);
  expect(row.sha256).toBe(resumeDigest(pdf));
  expect(row.size_bytes).toBe(pdf.length);
  expect(await store.get(row.object_key)).toEqual(pdf);
  const download=await request('candidate','GET',`/api/candidate/resume/${row.id}`);
  expect(download.statusCode).toBe(200);
  expect(download.rawPayload).toEqual(pdf);
 });
 it('serves a resume still stored in the pre-S3 base64 column',async()=>{
  const legacyId='11111111-1111-4111-8111-111111111111';
  await db.query('INSERT INTO candidate_resumes(id,candidate_id,filename,content_base64,size_bytes) VALUES($1,$2,$3,$4,$5)',[legacyId,candidateId,'legacy.pdf',pdf.toString('base64'),pdf.length]);
  const download=await request('candidate','GET',`/api/candidate/resume/${legacyId}`);
  expect(download.statusCode).toBe(200);
  expect(download.rawPayload).toEqual(pdf);
 });
 it('backfills legacy base64 rows into the object store and is safe to re-run',async()=>{
  const report=await backfillResumes(db,store,{});
  expect(report.moved).toBe(1);
  const row=(await db.query("SELECT object_key,content_base64 FROM candidate_resumes WHERE filename='legacy.pdf'")).rows[0];
  expect(row.content_base64).toBeNull();
  expect(await store.get(row.object_key)).toEqual(pdf);
  expect((await backfillResumes(db,store,{})).moved).toBe(0);
  expect((await backfillResumes(db,store,{dryRun:true})).scanned).toBe(0);
 });
 it('rejects a missing object instead of returning an empty file',async()=>{
  const uploaded=await request('candidate','POST','/api/candidate/resume',{filename:'gone.pdf',content:pdf.toString('base64')});
  const id=uploaded.json().id;
  await store.delete(`${candidateId}/${id}.pdf`);
  expect((await request('candidate','GET',`/api/candidate/resume/${id}`)).statusCode).toBe(404);
 });
});

describe('S3 object store',()=>{
 it('sends encrypted PutObject/GetObject/DeleteObject calls under the configured prefix',async()=>{
  const calls:{name:string;input:any}[]=[];
  const client={send:async(command:any)=>{
   calls.push({name:command.constructor.name,input:command.input});
   if(command.constructor.name==='GetObjectCommand')return {Body:{transformToByteArray:async()=>new Uint8Array(pdf)}};
   return {};
  }};
  const s3=s3Store({bucket:'hiring-artifacts-test',region:'ap-south-1',prefix:'resumes',client:client as any});
  await s3.put('candidate/1.pdf',pdf,'application/pdf');
  expect(calls[0]).toEqual({name:'PutObjectCommand',input:{Bucket:'hiring-artifacts-test',Key:'resumes/candidate/1.pdf',Body:pdf,ContentType:'application/pdf',ServerSideEncryption:'AES256'}});
  expect(await s3.get('candidate/1.pdf')).toEqual(pdf);
  expect(calls[1].input).toEqual({Bucket:'hiring-artifacts-test',Key:'resumes/candidate/1.pdf'});
  await s3.delete('candidate/1.pdf');
  expect(calls[2].name).toBe('DeleteObjectCommand');
 });
 it('treats a missing S3 object as absent and refuses path traversal keys',async()=>{
  const missing={send:async()=>{throw Object.assign(new Error('The specified key does not exist.'),{name:'NoSuchKey'})}};
  const s3=s3Store({bucket:'b',region:'ap-south-1',client:missing as any});
  expect(await s3.get('candidate/1.pdf')).toBeNull();
  await expect(s3.put('../escape.pdf',pdf,'application/pdf')).rejects.toThrow(/Invalid object key/);
 });
});
