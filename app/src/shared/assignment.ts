import {z} from 'zod';

export const rubricCriterionSchema=z.object({
 title:z.string().trim().min(3).max(200),
 weight:z.number().int().min(1).max(100),
 description:z.string().trim().max(2000).default('')
});
/** The brief is either an uploaded PDF or a link the manager already hosts somewhere else. */
export const assignmentBriefSchema=z.discriminatedUnion('type',[
 z.object({type:z.literal('FILE'),objectKey:z.string().trim().min(1).max(500),filename:z.string().trim().min(1).max(200),sizeBytes:z.number().int().min(1)}),
 z.object({type:z.literal('LINK'),url:z.url().max(2000)})
]);
export const assignmentConfigSchema=z.object({
 /** Legacy text brief, still accepted so briefs saved before uploads existed keep working. */
 problemStatement:z.string().trim().min(10).max(20000).optional(),
 brief:assignmentBriefSchema.optional(),
 durationDays:z.number().int().min(1).max(90),
 emailSubject:z.string().trim().min(3).max(300),
 emailBody:z.string().trim().min(10).max(10000),
 attachmentName:z.string().trim().min(3).max(200).optional(),
 rubric:z.array(rubricCriterionSchema).min(1).max(20)
}).refine(config=>Boolean(config.brief||config.problemStatement),{message:'Upload the assignment PDF or provide a link to it'});
export type RubricCriterion=z.infer<typeof rubricCriterionSchema>;
export type AssignmentBrief=z.infer<typeof assignmentBriefSchema>;
export type AssignmentConfig=z.infer<typeof assignmentConfigSchema>;

export const assignmentDueDate=(sentAt:Date,durationDays:number)=>{
 const due=new Date(sentAt);
 due.setUTCDate(due.getUTCDate()+durationDays);
 return due;
};
