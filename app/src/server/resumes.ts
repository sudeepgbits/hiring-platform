import {createHash} from 'node:crypto';
import type {ObjectStore} from './storage.js';

export const resumeObjectKey=(candidateId:string,resumeId:string)=>`${candidateId}/${resumeId}.pdf`;
export const resumeDigest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');

export interface ResumeRow {object_key:string|null;content_base64:string|null;}

/** Bytes for a stored resume: the object store first, then the pre-migration base64 column. */
export async function resumeBody(store:ObjectStore,row:ResumeRow):Promise<Buffer|null>{
 if(row.object_key){const bytes=await store.get(row.object_key);if(bytes)return bytes;}
 return row.content_base64?Buffer.from(row.content_base64,'base64'):null;
}
