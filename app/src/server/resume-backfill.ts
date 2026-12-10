import {database} from './db.js';
import {objectStore} from './storage.js';
import {resumeObjectKey,resumeDigest} from './resumes.js';

export interface BackfillReport {scanned:number;moved:number;skipped:number;dryRun:boolean;}

/**
 * Moves resumes stored in the pre-S3 base64 column into the object store.
 * Safe to re-run: rows that already have an object_key are skipped, and the
 * source column is only cleared after the object is written and read back.
 */
export async function backfillResumes(db:any,storage:ReturnType<typeof objectStore>,options:{dryRun?:boolean;log?:(line:string)=>void}={}):Promise<BackfillReport>{
 const log=options.log??(()=>{});const dryRun=!!options.dryRun;
 const rows=(await db.query("SELECT id,candidate_id,content_base64 FROM candidate_resumes WHERE object_key IS NULL AND content_base64 IS NOT NULL")).rows as {id:string;candidate_id:string;content_base64:string}[];
 const report={scanned:rows.length,moved:0,skipped:0,dryRun};
 for(const row of rows){
  const key=resumeObjectKey(row.candidate_id,row.id);
  const bytes=Buffer.from(row.content_base64,'base64');
  if(!bytes.length||bytes.subarray(0,5).toString()!=='%PDF-'){report.skipped++;log(`skipped ${row.id}: not a PDF payload`);continue;}
  if(dryRun){report.moved++;log(`would move ${row.id} -> ${key} (${bytes.length} bytes)`);continue;}
  await storage.put(key,bytes,'application/pdf');
  const stored=await storage.get(key);
  if(!stored||resumeDigest(stored)!==resumeDigest(bytes)){report.skipped++;log(`skipped ${row.id}: verification against ${key} failed; source row left unchanged`);continue;}
  await db.query('UPDATE candidate_resumes SET object_key=$1,sha256=$2,content_base64=NULL WHERE id=$3',[key,resumeDigest(bytes),row.id]);
  report.moved++;log(`moved ${row.id} -> ${key} (${bytes.length} bytes)`);
 }
 return report;
}

if(import.meta.url===`file://${process.argv[1]}`){
 if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
 const db=await database(process.env.DATABASE_URL);
 const storage=objectStore(process.env);
 console.log(`Resume store: ${storage.kind}`);
 const report=await backfillResumes(db,storage,{dryRun:process.argv.includes('--dry-run'),log:line=>console.log(line)});
 console.log(JSON.stringify(report));
 await db.close();
}
