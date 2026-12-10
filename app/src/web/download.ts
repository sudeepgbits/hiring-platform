/** Fetch a protected file with the session token and hand it to the browser as a download. */
export async function downloadFile(path:string,token:string,filename:string){
 const r=await fetch('/api'+path,{headers:{Authorization:`Bearer ${token}`}});
 if(!r.ok){const data=await r.json().catch(()=>({}));throw new Error(data.error??'Could not download that file');}
 const url=URL.createObjectURL(await r.blob());
 const link=document.createElement('a');
 link.href=url;link.download=filename;
 link.click();
 URL.revokeObjectURL(url);
}
