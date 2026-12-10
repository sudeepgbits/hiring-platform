export const STAGES = [
 ['NEEDS_REVIEW','Needs Review'],['SHORTLISTED','Shortlisted'],['ASSIGNMENT_SENT','Assignment Sent'],['ASSIGNMENT_RECEIVED','Assignment Received'],['INTERVIEW_1','Interview 1'],['INTERVIEW_2','Interview 2'],['INTERVIEW_3','Interview 3'],['HR_ROUND','HR Round'],['SHORTLISTED_FOR_HIRE','Shortlisted for Hire'],['HIRED','Hired']
] as const;
export const ROUNDS = [['ASSIGNMENTS','Assignments'],['INTERVIEW_1','Interview 1'],['INTERVIEW_2','Interview 2'],['INTERVIEW_3','Interview 3'],['HR_ROUND','HR Round']] as const;
export type Stage=typeof STAGES[number][0];
export const roundForStage:Record<string,string>={ASSIGNMENT_SENT:'ASSIGNMENTS',ASSIGNMENT_RECEIVED:'ASSIGNMENTS',INTERVIEW_1:'INTERVIEW_1',INTERVIEW_2:'INTERVIEW_2',INTERVIEW_3:'INTERVIEW_3',HR_ROUND:'HR_ROUND'};
export const stageLabel=(stage:string)=>STAGES.find(([key])=>key===stage)?.[1]??'Closed';
