import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
export interface DB {
 query(sql:string, params?:any[]):Promise<{rows:any[]}>;
 transaction<T>(fn:(db:DB)=>Promise<T>):Promise<T>;
 close():Promise<void>;
}
export async function database(url?:string, path?:string):Promise<DB> {
 if(url){
  const pool = new pg.Pool({connectionString:url});
  const wrap=(client:pg.Pool|pg.PoolClient):DB=>({
   query:(sql,params)=>client.query(sql,params),
   transaction:async fn=>{const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(wrap(c));await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}},
   close:()=>pool.end()
  });
  return wrap(pool);
 }
 const p=new PGlite(path);
 const wrap=(client:any):DB=>({query:(sql,params)=>client.query(sql,params),transaction:fn=>client.transaction((tx:any)=>fn(wrap(tx))),close:()=>p.close()});
 return wrap(p);
}
export async function migrate(db:DB){
 await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
 for(const [version,file] of [['001','001_foundation.sql'],['002','002_position_profile.sql'],['003','003_eligibility.sql'],['004','004_hiring_workspace.sql'],['005','005_resume_objects.sql'],['006','006_assignments.sql'],['007','007_hiring_journey.sql'],['008','008_assignment_library.sql']]) await db.transaction(async tx=>{
  const found=await tx.query('SELECT version FROM schema_migrations WHERE version=$1',[version]);
  if(found.rows.length)return;
  const sql=await readFile(new URL(`../../migrations/${file}`,import.meta.url),'utf8');
  for(const statement of sql.split(';').filter(s=>s.trim())) await tx.query(statement);
  await tx.query('INSERT INTO schema_migrations(version) VALUES($1)',[version]);
 });
}
