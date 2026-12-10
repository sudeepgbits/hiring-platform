import {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';
import {mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

/** Private binary artifact store. Resumes live here, never in PostgreSQL. */
export interface ObjectStore {
 readonly kind:'s3'|'filesystem'|'memory';
 put(key:string,body:Buffer,contentType:string):Promise<void>;
 get(key:string):Promise<Buffer|null>;
 delete(key:string):Promise<void>;
}

const safeKey=(key:string)=>{
 if(!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(key)||key.includes('..'))throw new Error(`Invalid object key: ${key}`);
 return key;
};

export function s3Store(options:{bucket:string;region:string;prefix?:string;client?:S3Client}):ObjectStore{
 const client=options.client??new S3Client({region:options.region});
 const prefix=(options.prefix??'').replace(/^\/+|\/+$/g,'');
 const full=(key:string)=>prefix?`${prefix}/${key}`:key;
 const missing=(e:unknown)=>['NoSuchKey','NotFound','404'].includes(String((e as {name?:string}).name))||(e as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode===404;
 return {
  kind:'s3',
  async put(key,body,contentType){
   await client.send(new PutObjectCommand({Bucket:options.bucket,Key:full(safeKey(key)),Body:body,ContentType:contentType,ServerSideEncryption:'AES256'}));
  },
  async get(key){
   try{
    const result=await client.send(new GetObjectCommand({Bucket:options.bucket,Key:full(safeKey(key))}));
    const body=result.Body as {transformToByteArray?:()=>Promise<Uint8Array>}|undefined;
    if(!body?.transformToByteArray)throw new Error(`Object ${key} has an unreadable body`);
    return Buffer.from(await body.transformToByteArray());
   }catch(e){if(missing(e))return null;throw e;}
  },
  async delete(key){try{await client.send(new DeleteObjectCommand({Bucket:options.bucket,Key:full(safeKey(key))}));}catch(e){if(!missing(e))throw e;}
  }
 };
}

/** Local development store for machines without S3. Never used when S3_BUCKET is set. */
export function filesystemStore(root:string):ObjectStore{
 const path=(key:string)=>join(root,safeKey(key));
 return {
  kind:'filesystem',
  async put(key,body){const file=path(key);await mkdir(dirname(file),{recursive:true});await writeFile(file,body);},
  async get(key){try{return await readFile(path(key));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}},
  async delete(key){try{await unlink(path(key));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}
 };
}

/** Process-local store for tests. */
export function memoryStore():ObjectStore{
 const objects=new Map<string,Buffer>();
 return {
  kind:'memory',
  async put(key,body){objects.set(safeKey(key),Buffer.from(body));},
  async get(key){const found=objects.get(safeKey(key));return found?Buffer.from(found):null;},
  async delete(key){objects.delete(safeKey(key));}
 };
}

export function objectStore(env:NodeJS.ProcessEnv):ObjectStore{
 if(env.S3_BUCKET)return s3Store({bucket:env.S3_BUCKET,region:env.S3_REGION??env.AWS_REGION??'ap-south-1',prefix:env.S3_RESUME_PREFIX??'resumes'});
 return filesystemStore(env.RESUME_DIR??'.local/resumes');
}
