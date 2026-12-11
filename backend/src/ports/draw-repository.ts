import type * as S from '@ssanta/shared';

type Rnd = S.RandomIntFn;

export interface DrawRepository {
  listExclusions(groupId: string, actorUid: string): Promise<S.ListExclusionsResponse>;
  createExclusion(
    groupId: string,
    actorUid: string,
    input: S.CreateExclusionRequest,
    now: Date,
  ): Promise<S.CreateExclusionResponse>;
  deleteExclusion(
    gid: string,
    uid: string,
    exclusionId: string,
  ): Promise<S.DeleteExclusionResponse>;
  executeDraw(gid: string, uid: string, randomInt: Rnd, now: Date): Promise<S.DrawRoundSummary>;
  executeRedraw(gid: string, uid: string, randomInt: Rnd, now: Date): Promise<S.DrawRoundSummary>;
  getMyAssignment(groupId: string, callerUid: string): Promise<S.MyAssignmentResponse>;
  discloseMatchGraph(
    gid: string,
    uid: string,
    confirmSpoilSurprise: boolean,
    now: Date,
  ): Promise<S.DiscloseMatchGraphResponse>;
}
