import {describe,it,expect} from 'vitest';
import {eligibilitySchema,evaluateEligibility,publicQuestions} from '../src/shared/eligibility';
const configuration=eligibilitySchema.parse({questions:[{id:'experience',prompt:'Years of Python experience?',type:'NUMBER',operator:'GTE',threshold:2},{id:'notice',prompt:'Notice period in days?',type:'NUMBER',operator:'LTE',threshold:30},{id:'location',prompt:'Can you work from Bangalore?',type:'BOOLEAN',expected:true}],failureAction:'REVIEW'});
describe('Eligibility rules',()=>{
 it('includes exact numeric boundaries',()=>{expect(evaluateEligibility(configuration,{experience:2,notice:30,location:true}).status).toBe('ELIGIBILITY_PASS');});
 it('routes mismatches to review by default',()=>{expect(evaluateEligibility(configuration,{experience:1,notice:31,location:false}).status).toBe('ELIGIBILITY_REVIEW');});
 it('only rejects when explicitly configured',()=>{expect(evaluateEligibility({...configuration,failureAction:'REJECT'},{experience:1,notice:0,location:true}).status).toBe('REJECTED');});
 it('rejects missing, unknown, coerced and non-finite answers',()=>{
  for(const answers of [{experience:2,notice:30},{experience:'2',notice:30,location:true},{experience:Infinity,notice:30,location:true},{experience:2,notice:30,location:true,extra:1}])expect(()=>evaluateEligibility(configuration,answers)).toThrow();
 });
 it('does not leak internal thresholds in candidate questions',()=>{expect(publicQuestions(configuration)[0]).toEqual({id:'experience',prompt:'Years of Python experience?',type:'NUMBER'});});
 it('rejects duplicate question IDs and invalid thresholds',()=>{
  expect(eligibilitySchema.safeParse({...configuration,questions:[configuration.questions[0],configuration.questions[0]]}).success).toBe(false);
  expect(eligibilitySchema.safeParse({questions:[{id:'x',prompt:'Years of experience?',type:'NUMBER',operator:'GTE',threshold:-1}]}).success).toBe(false);
 });
});
