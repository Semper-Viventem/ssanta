import * as S from '@ssanta/shared';
import type { Clock } from '../ports/clock.js';
import type { DrawRepository } from '../ports/draw-repository.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';

export interface ExclusionBaseParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
  readonly drawRepository: DrawRepository;
}

export async function listGroupExclusions(p: ExclusionBaseParams) {
  const res = await p.drawRepository.listExclusions(p.groupId, p.authUser.uid);
  return assertResponseSchema(S.ListExclusionsResponseSchema, res, 'list exclusions');
}

export async function createGroupExclusion(
  p: ExclusionBaseParams & { readonly input: unknown; readonly clock: Clock },
) {
  const i = S.CreateExclusionRequestSchema.parse(p.input);
  const res = await p.drawRepository.createExclusion(p.groupId, p.authUser.uid, i, p.clock.now());
  return assertResponseSchema(S.CreateExclusionResponseSchema, res, 'create exclusion');
}

export async function deleteGroupExclusion(
  p: ExclusionBaseParams & { readonly exclusionId: string },
) {
  const res = await p.drawRepository.deleteExclusion(p.groupId, p.authUser.uid, p.exclusionId);
  return assertResponseSchema(S.DeleteExclusionResponseSchema, res, 'delete exclusion');
}
