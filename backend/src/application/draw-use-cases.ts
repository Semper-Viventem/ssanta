import * as S from '@ssanta/shared';
import { z } from 'zod';
import type { Clock } from '../ports/clock.js';
import type { DrawRepository } from '../ports/draw-repository.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';

const DiscloseEnvelopeSchema = z.object({ confirmSpoilSurprise: z.unknown().optional() }).strict();

export interface DrawBaseParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
  readonly drawRepository: DrawRepository;
}
type DrawActionParams = DrawBaseParams & {
  readonly randomInt: S.RandomIntFn;
  readonly clock: Clock;
};

export async function executeGroupDraw(p: DrawActionParams) {
  const { groupId, authUser, randomInt, clock } = p;
  const res = await p.drawRepository.executeDraw(groupId, authUser.uid, randomInt, clock.now());
  return assertResponseSchema(S.DrawRoundSummarySchema, res, 'execute draw');
}

export async function executeGroupRedraw(p: DrawActionParams & { readonly input: unknown }) {
  S.ExecuteRedrawRequestSchema.parse(p.input);
  const { groupId, authUser, randomInt, clock } = p;
  const res = await p.drawRepository.executeRedraw(groupId, authUser.uid, randomInt, clock.now());
  return assertResponseSchema(S.DrawRoundSummarySchema, res, 'execute redraw');
}

export async function getMyGroupAssignment(p: DrawBaseParams) {
  const res = await p.drawRepository.getMyAssignment(p.groupId, p.authUser.uid);
  return assertResponseSchema(S.MyAssignmentResponseSchema, res, 'my assignment');
}

export async function discloseGroupMatchGraph(
  p: DrawBaseParams & { readonly input: unknown; readonly clock: Clock },
) {
  const env = DiscloseEnvelopeSchema.parse(p.input);
  const ok = S.DiscloseMatchGraphRequestSchema.safeParse(env).success;
  const { groupId, authUser, clock } = p;
  const res = await p.drawRepository.discloseMatchGraph(groupId, authUser.uid, ok, clock.now());
  return assertResponseSchema(S.DiscloseMatchGraphResponseSchema, res, 'disclose match graph');
}
