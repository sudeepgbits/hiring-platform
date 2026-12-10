import { createRemoteJWKSet, jwtVerify } from 'jose';
import { CognitoIdentityProviderClient, GetUserCommand, AdminListGroupsForUserCommand } from '@aws-sdk/client-cognito-identity-provider';
export type Identity={sub:string; email:string; groups:string[]};
export type Auth=(authorization?:string)=>Promise<Identity>;
export const demoUsers:Record<string,Identity>={
 owner:{sub:'demo-owner',email:'owner@example.test',groups:['OWNER']},
 employer:{sub:'demo-employer',email:'employer@example.test',groups:['EMPLOYER']},
 candidate2:{sub:'demo-candidate-2',email:'candidate2@example.test',groups:['CANDIDATE']},
 candidate:{sub:'demo-candidate',email:'candidate@example.test',groups:['CANDIDATE']}
};
export function createAuth(env:NodeJS.ProcessEnv):Auth {
 if(env.AUTH_MODE==='demo'){
  if(env.NODE_ENV==='production')throw new Error('Demo authentication is forbidden in production');
  return async token=>{const identity=demoUsers[token?.replace(/^Bearer /,'')??''];if(!identity)throw new Error('Unauthorized');return identity;};
 }
 if(env.AUTH_MODE!=='cognito'||!env.COGNITO_USER_POOL_ID||!env.COGNITO_CLIENT_ID)throw new Error('Configure AUTH_MODE and Cognito settings, or explicitly enable demo authentication locally');
 const issuer=`https://cognito-idp.${env.AWS_REGION??'ap-south-1'}.amazonaws.com/${env.COGNITO_USER_POOL_ID}`;
 const client=new CognitoIdentityProviderClient({region:env.AWS_REGION??'ap-south-1'});
 const jwks=createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
 return async authorization=>{
  if(!authorization?.startsWith('Bearer '))throw new Error('Unauthorized');
  const {payload}=await jwtVerify(authorization.slice(7),jwks,{issuer,algorithms:['RS256']});
  if(payload.token_use!=='access'||payload.client_id!==env.COGNITO_CLIENT_ID||!payload.sub)throw new Error('Invalid access token');
  const current=await client.send(new GetUserCommand({AccessToken:authorization.slice(7)}));
  const attributes=Object.fromEntries((current.UserAttributes??[]).map(a=>[a.Name,a.Value]));
  if(attributes.email_verified!=='true'||attributes.sub!==payload.sub)throw new Error('Verified email required');
  const groups:string[]=[];let next:string|undefined;
  do {
   const page=await client.send(new AdminListGroupsForUserCommand({UserPoolId:env.COGNITO_USER_POOL_ID,Username:current.Username!,NextToken:next}));
   groups.push(...(page.Groups??[]).flatMap(g=>g.GroupName?[g.GroupName]:[]));next=page.NextToken;
  }while(next);
  return {sub:payload.sub,email:attributes.email!,groups};
 };
}
