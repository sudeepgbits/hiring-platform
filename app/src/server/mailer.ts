import {SESv2Client,SendEmailCommand} from '@aws-sdk/client-sesv2';

export interface Mail {to:string;subject:string;body:string;attachment?:{filename:string;content:Buffer;contentType:string};}

export interface Mailer {send(mail:Mail):Promise<void>;readonly kind:string;}

export function createMailer(env:NodeJS.ProcessEnv):Mailer{
 if(env.AWS_SES_FROM_EMAIL){
  const client=new SESv2Client({region:env.S3_REGION??env.AWS_REGION??'ap-south-1'});
  return {
   kind:'ses',
   async send(mail){
    // Raw MIME so a PDF attachment can ride along with the covering email.
    const boundary=`----=_${Math.random().toString(36).slice(2)}`;
    const mime=[
     `From:${env.AWS_SES_FROM_EMAIL}`,`To:${mail.to}`,`Subject:${mail.subject}`,'MIME-Version:1.0',
     mail.attachment
      ?[`Content-Type:multipart/mixed; boundary="${boundary}"`,'',
        `--${boundary}`,'Content-Type:text/plain; charset=utf-8','',mail.body,
        `--${boundary}`,`Content-Type:${mail.attachment.contentType}; name="${mail.attachment.filename}"`,'Content-Transfer-Encoding:base64','Content-Disposition:attachment', '',
        mail.attachment.content.toString('base64'),`--${boundary}--`]
      :['Content-Type:text/plain; charset=utf-8','',mail.body]
    ].flat().join('\r\n');
    await client.send(new SendEmailCommand({FromEmailAddress:env.AWS_SES_FROM_EMAIL,Destination:{ToAddresses:[mail.to]},Content:{Raw:{Data:Buffer.from(mime)}}}));
   }
  };
 }
 return {kind:'log',async send(mail){console.log(`[mailer:${mail.to}] ${mail.subject}${mail.attachment?` (attachment ${mail.attachment.filename}, ${mail.attachment.content.length} bytes)`:''}\n${mail.body}`);}};
}
