import React,{useState} from 'react';
import type {AssignmentBrief} from '../shared/assignment';

/** Chooses how the assignment brief reaches the candidate: an uploaded PDF or a link to one. */
export function BriefPicker({api,value,onChange,disabled}:{api:(path:string,body?:unknown)=>Promise<any>;value:AssignmentBrief|null;onChange:(brief:AssignmentBrief|null)=>void;disabled?:boolean}){
 const [mode,setMode]=useState<'FILE'|'LINK'>(value?.type??'FILE');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const upload=async(file:File|undefined)=>{
  setError('');
  if(!file)return onChange(null);
  setBusy(true);
  try{
   if(!/\.pdf$/i.test(file.name))throw new Error('Upload the brief as a PDF');
   if(file.size>5*1024*1024)throw new Error('The brief PDF must be at most 5 MB');
   const content=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).replace(/^data:[^,]*,/,''));
    reader.onerror=()=>reject(new Error('Could not read that file'));
    reader.readAsDataURL(file);
   });
   const saved=await api('/employer/assignment-brief',{filename:file.name,content});
   onChange({type:'FILE',objectKey:saved.objectKey,filename:saved.filename,sizeBytes:saved.sizeBytes});
  }catch(e:any){setError(e?.message??'Upload failed');onChange(null);}
  finally{setBusy(false);}
 };
 const choose=(next:'FILE'|'LINK')=>{setMode(next);setError('');onChange(null);};
 return <fieldset className="wide brief-picker"><legend>Assignment brief</legend>
  <div className="brief-modes">
   <label className="checkbox-row"><input type="radio" name="briefMode" checked={mode==='FILE'} disabled={disabled||busy} onChange={()=>choose('FILE')}/> Upload a PDF</label>
   <label className="checkbox-row"><input type="radio" name="briefMode" checked={mode==='LINK'} disabled={disabled||busy} onChange={()=>choose('LINK')}/> Provide a link</label>
  </div>
  {mode==='FILE'
   ?<label className="wide">Brief PDF<input key="brief-file" type="file" accept="application/pdf,.pdf" disabled={disabled||busy} onChange={e=>void upload(e.target.files?.[0])}/><small>{value?.type==='FILE'?`Uploaded ${value.filename} · ${Math.max(1,Math.round(value.sizeBytes/1024))} KB. This file is attached to the covering email.`:'PDF up to 5 MB. It is attached to the covering email, so the candidate never needs an account elsewhere.'}</small></label>
   :<label className="wide">Brief link<input key="brief-link" type="url" placeholder="https://drive.example.com/assignment.pdf" value={value?.type==='LINK'?value.url:''} disabled={disabled||busy} onChange={e=>onChange(e.target.value?{type:'LINK',url:e.target.value}:null)}/><small>Included in the covering email so the candidate can open it.</small></label>}
  {busy&&<small role="status">Uploading the brief…</small>}
  {error&&<small role="alert" className="error">{error}</small>}
 </fieldset>;
}
