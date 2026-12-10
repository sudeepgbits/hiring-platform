import { z } from 'zod';
const base={id:z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),prompt:z.string().trim().min(5).max(500)};
export const questionSchema=z.discriminatedUnion('type',[
 z.object({...base,type:z.literal('NUMBER'),operator:z.enum(['GTE','LTE']),threshold:z.number().finite().min(0).max(1e12)}),
 z.object({...base,type:z.literal('BOOLEAN'),expected:z.boolean()})
]);
export const eligibilitySchema=z.object({questions:z.array(questionSchema).max(20),failureAction:z.enum(['REVIEW','REJECT']).default('REVIEW')}).refine(x=>new Set(x.questions.map(q=>q.id)).size===x.questions.length,'Question IDs must be unique');
export type Eligibility=z.infer<typeof eligibilitySchema>;
export type PublicQuestion={id:string;prompt:string;type:'NUMBER'|'BOOLEAN'};
export function publicQuestions(definition:Eligibility):PublicQuestion[]{return definition.questions.map(({id,prompt,type})=>({id,prompt,type}));}
export function evaluateEligibility(definition:Eligibility,answers:Record<string,unknown>){
 const ids=new Set(definition.questions.map(q=>q.id));
 if(Object.keys(answers).some(key=>!ids.has(key)))throw new Error('Answers contain an unknown question');
 const checks=definition.questions.map(q=>{
  const answer=answers[q.id];
  if(q.type==='NUMBER'){
   if(typeof answer!=='number'||!Number.isFinite(answer)||answer<0||answer>1e12)throw new Error(`A valid number is required: ${q.prompt}`);
   const passed=q.operator==='GTE'?answer>=q.threshold:answer<=q.threshold;
   return {questionId:q.id,prompt:q.prompt,answer,passed,reason:`Answered ${answer}; requires ${q.operator==='GTE'?'at least':'at most'} ${q.threshold}.`};
  }
  if(typeof answer!=='boolean')throw new Error(`A yes/no answer is required: ${q.prompt}`);
  return {questionId:q.id,prompt:q.prompt,answer,passed:answer===q.expected,reason:`Answered ${answer?'Yes':'No'}; requires ${q.expected?'Yes':'No'}.`};
 });
 const passed=checks.every(check=>check.passed);
 return {passed,checks,status:definition.questions.length===0?'APPLIED':passed?'ELIGIBILITY_PASS':definition.failureAction==='REJECT'?'REJECTED':'ELIGIBILITY_REVIEW'};
}
