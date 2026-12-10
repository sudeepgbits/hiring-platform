import React,{useEffect,useState} from 'react';
import {CognitoIdentityProviderClient,SignUpCommand,ConfirmSignUpCommand,ResendConfirmationCodeCommand,InitiateAuthCommand,RespondToAuthChallengeCommand,GlobalSignOutCommand,type AuthenticationResultType} from '@aws-sdk/client-cognito-identity-provider';
export type Session={token:string;accountType:'candidate'|'employer';logout:()=>void};
type Config={mode:string;region:string;clientId?:string;configured:boolean};
export function Authentication({children}:{children:(session:Session|null)=>React.ReactNode}){
 const [config,setConfig]=useState<Config>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[email,setEmail]=useState(''),[kind,setKind]=useState<'candidate'|'employer'>('candidate'),[signup,setSignup]=useState(false),[step,setStep]=useState<'email'|'confirm'|'otp'>('email'),[challenge,setChallenge]=useState(''),[tokens,setTokens]=useState<AuthenticationResultType>();
 useEffect(()=>{fetch('/api/auth/config').then(r=>{if(!r.ok)throw new Error('Authentication service unavailable');return r.json();}).then(setConfig).catch(e=>setError(e.message));},[]);
 const client=new CognitoIdentityProviderClient({region:config?.region??'ap-south-1'});
 function accept(result:AuthenticationResultType|undefined){if(!result?.AccessToken)throw new Error('Sign-in did not return a session');setTokens(result);setError('');}
 useEffect(()=>{
  if(!tokens?.RefreshToken||!config?.clientId)return;
  const timer=setTimeout(()=>{client.send(new InitiateAuthCommand({ClientId:config.clientId,AuthFlow:'REFRESH_TOKEN_AUTH',AuthParameters:{REFRESH_TOKEN:tokens.RefreshToken!}})).then(r=>accept({...r.AuthenticationResult,RefreshToken:tokens.RefreshToken})).catch(()=>{setTokens(undefined);setStep('email');setError('Your session expired. Please sign in again.');});},Math.max(30,(tokens.ExpiresIn??300)-60)*1000);
  return()=>clearTimeout(timer);
 },[tokens,config?.clientId]);
 async function run(fn:()=>Promise<void>){setBusy(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function login(){
  const r=await client.send(new InitiateAuthCommand({ClientId:config!.clientId,AuthFlow:'USER_AUTH',AuthParameters:{USERNAME:email.trim(),PREFERRED_CHALLENGE:'EMAIL_OTP'}}));
  if(r.AuthenticationResult){accept(r.AuthenticationResult);return;}
  if(r.ChallengeName!=='EMAIL_OTP'||!r.Session)throw new Error('Email-code login is unavailable for this account. Contact the platform owner.');
  setChallenge(r.Session);setStep('otp');
 }
 async function start(){
  if(signup){await client.send(new SignUpCommand({ClientId:config!.clientId,Username:email.trim(),UserAttributes:[{Name:'email',Value:email.trim()}]}));setStep('confirm');}
  else await login();
 }
 async function verify(code:string){
  if(step==='confirm'){await client.send(new ConfirmSignUpCommand({ClientId:config!.clientId,Username:email.trim(),ConfirmationCode:code}));await login();}
  else {const r=await client.send(new RespondToAuthChallengeCommand({ClientId:config!.clientId,ChallengeName:'EMAIL_OTP',Session:challenge,ChallengeResponses:{USERNAME:email.trim(),EMAIL_OTP_CODE:code}}));accept(r.AuthenticationResult);}
 }
 if(config?.mode==='demo')return <>{children(null)}</>;
 if(tokens?.AccessToken)return <>{children({token:tokens.AccessToken,accountType:kind,logout:()=>{const token=tokens.AccessToken;setTokens(undefined);setStep('email');void client.send(new GlobalSignOutCommand({AccessToken:token})).catch(()=>{});}})}</>;
 return <div className="login-shell"><section className="login-card"><div className="brand login-brand">H / Hiring</div><p className="eyebrow">YOUR NEXT CHAPTER STARTS HERE</p><h1>{signup?'Create your account':'Welcome back'}</h1><p>{step==='email'?'Sign in securely with a code sent to your email.':step==='confirm'?`Enter the registration code sent to ${email}.`:`Enter the sign-in code sent to ${email}.`}</p>{error&&<div className="notice" role="alert">{error}</div>}{!config?<p>Connecting to authentication…</p>:!config.configured?<p>Cognito setup is in progress. Login will become available after sender verification and user-pool deployment.</p>:<form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void run(()=>step==='email'?start():verify(String(data.get('code'))));}}>{step==='email'?<><label>Email address<input type="email" value={email} autoComplete="email" onChange={e=>setEmail(e.target.value)} required/></label>{signup&&<label>I’m joining as<select value={kind} onChange={e=>setKind(e.target.value as any)}><option value="candidate">Candidate</option><option value="employer">Manager</option></select></label>}</>:<label>Verification code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,8}" required key={step}/></label>}<button disabled={busy}>{busy?'Please wait…':step==='email'?(signup?'Create account':'Send sign-in code'):'Verify code'}</button>{step!=='email'&&<button type="button" className="secondary" disabled={busy} onClick={()=>run(async()=>{if(step==='confirm')await client.send(new ResendConfirmationCodeCommand({ClientId:config.clientId,Username:email.trim()}));else await login();})}>Resend code</button>}</form>}{step==='email'?<button className="text-button" disabled={busy} onClick={()=>{setSignup(!signup);setError('');}}>{signup?'Already registered? Sign in':'New here? Create an account'}</button>:<button className="text-button" disabled={busy} onClick={()=>{setStep('email');setChallenge('');}}>Use another email</button>}<p className="login-note">Manager accounts require approval. Owner and Admin access is assigned by the platform owner.</p></section></div>;
}
