import React,{useEffect,useMemo,useState} from 'react';
import {createPortal} from 'react-dom';
import type {AssignmentConfig} from '../shared/assignment';
import {AssignmentFields,assignmentDraft,draftConfig,draftProblem,type AssignmentDraft} from './Assignment';

type LibraryEntry={id:string;name:string;config:AssignmentConfig};

/**
 * Picks the take-home assignment for a journey step from the organisation's
 * assignment library, or defines a new one in a bottom sheet. The step keeps a
 * copy of the chosen config, so editing the library later never rewrites a
 * position that is already running.
 */
export function AssignmentPicker({value,onSelect,busy,api}:{
 value:AssignmentConfig|null;onSelect:(config:AssignmentConfig|null)=>void;busy:boolean;api:(path:string,body?:unknown)=>Promise<any>;
}){
 const [library,setLibrary]=useState<LibraryEntry[]>([]);
 const [loadError,setLoadError]=useState('');
 const [open,setOpen]=useState(false);
 const [name,setName]=useState('');
 const [draft,setDraft]=useState<AssignmentDraft>(()=>assignmentDraft(value));
 const [error,setError]=useState('');
 const [saving,setSaving]=useState(false);

 useEffect(()=>{
  let live=true;
  api('/employer/assignments').then((rows:LibraryEntry[])=>{if(live)setLibrary(rows);}).catch((e:Error)=>{if(live)setLoadError(e.message);});
  return ()=>{live=false;};
 },[]);

 const selectedId=useMemo(()=>library.find(entry=>JSON.stringify(entry.config)===JSON.stringify(value))?.id??'',[library,value]);

 const startSheet=()=>{
  setName('');setDraft(assignmentDraft(null));setError('');setOpen(true);
 };
 const close=()=>{setOpen(false);setError('');};

 const save=async()=>{
  const trimmed=name.trim();
  if(trimmed.length<3){setError('Give the assignment a name of at least 3 characters.');return;}
  const problem=draftProblem(draft);
  if(problem){setError(problem);return;}
  setError('');setSaving(true);
  try{
   const created:LibraryEntry=await api('/employer/assignments',{name:trimmed,config:draftConfig(draft)});
   setLibrary(current=>[...current,created].sort((a,b)=>a.name.toLowerCase().localeCompare(b.name.toLowerCase())));
   onSelect(created.config);
   setOpen(false);
  }catch(e){
   setError((e as Error).message);
  }finally{
   setSaving(false);
  }
 };

 return <div className="assignment-picker">
  <div className="assignment-picker-row">
   <label>Assignment<select value={selectedId} disabled={busy||saving} onChange={e=>{
    const entry=library.find(item=>item.id===e.target.value);
    onSelect(entry?entry.config:null);
   }}>
    <option value="">Select an assignment…</option>
    {library.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}
   </select></label>
   <button type="button" className="secondary" disabled={busy||saving} onClick={startSheet}>+ Create new assignment</button>
  </div>
  {value&&<small>{value.rubric.length} rubric criteri{value.rubric.length===1?'on':'a'} · {value.durationDays} day(s) · {value.brief?.type==='FILE'?value.brief.filename:value.brief?.type==='LINK'?'brief link':'legacy text brief'}</small>}
  {!value&&<small>No assignment yet — candidates cannot move into this step until one is attached.</small>}
  {loadError&&<small role="alert" className="error">{loadError}</small>}

  {open&&createPortal(<div className="sheet-backdrop" onClick={close}>
   <section className="assignment-sheet" role="dialog" aria-modal="true" aria-label="Create assignment" onClick={e=>e.stopPropagation()}>
    <div className="section-heading"><h3>New assignment</h3><button type="button" className="secondary" onClick={close} disabled={saving}>Close</button></div>
    <div className="job-form assignment-editor">
     <label className="wide">Assignment name<input value={name} maxLength={120} placeholder="e.g. Payments API take-home" onChange={e=>setName(e.target.value)} autoFocus/></label>
     <AssignmentFields draft={draft} onChange={setDraft} busy={saving} api={api}/>
     {error&&<small role="alert" className="error">{error}</small>}
     <div className="sheet-actions">
      <button type="button" className="secondary" onClick={close} disabled={saving}>Cancel</button>
      <button type="button" onClick={save} disabled={saving||busy}>{saving?'Saving…':'Save assignment'}</button>
     </div>
    </div>
   </section>
  </div>,document.body)}
 </div>;
}
