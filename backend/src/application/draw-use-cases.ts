import * as S from '@ssanta/shared';
import { z } from 'zod';
import type { Clock } from '../ports/clock.js';
import type { DrawRepository } from '../ports/draw-repository.js';
import type { NotificationSender } from '../ports/notification-sender.js';
import type { NotificationTargetRepository } from '../ports/notification-target-repository.js';
import type { VerifiedAuthUser } from '../ports/token-verifier.js';
import type { NotificationDispatchLogger } from './email-batch-dispatcher.js';
import { assertResponseSchema } from './group-lifecycle-use-cases.js';
import { dispatchDrawNotifications } from './notification-dispatch.js';

const DiscloseEnvelopeSchema = z.object({ confirmSpoilSurprise: z.unknown().optional() }).strict();

export interface DrawBaseParams {
  readonly authUser: VerifiedAuthUser;
  readonly groupId: string;
  readonly drawRepository: DrawRepository;
}
type DrawActionParams = DrawBaseParams & {
  readonly randomInt: S.RandomIntFn;
  readonly clock: Clock;
  readonly appBaseUrl?: string;
  readonly notificationTargetRepository?: NotificationTargetRepository;
  readonly notificationSender?: NotificationSender;
  readonly logger?: NotificationDispatchLogger;
};

async function notifyDrawParticipantsIfConfigured(
  p: DrawActionParams,
  drawId: string,
  category: Extract<S.NotificationKind, 'DRAW_READY' | 'REDRAW_READY'>,
): Promise<void> {
  if (
    p.notificationTargetRepository === undefined ||
    p.notificationSender === undefined ||
    p.appBaseUrl === undefined
  ) {
    return;
  }
  await dispatchDrawNotifications(
    {
      appBaseUrl: p.appBaseUrl,
      notificationTargetRepository: p.notificationTargetRepository,
      notificationSender: p.notificationSender,
      ...(p.logger !== undefined ? { logger: p.logger } : {}),
    },
    { groupId: p.groupId, drawId, category },
  );
}

export async function executeGroupDraw(p: DrawActionParams) {
  const { groupId, authUser, randomInt, clock } = p;
  const res = await p.drawRepository.executeDraw(groupId, authUser.uid, randomInt, clock.now());
  const summary = assertResponseSchema(S.DrawRoundSummarySchema, res, 'execute draw');
  await notifyDrawParticipantsIfConfigured(p, summary.drawId, 'DRAW_READY');
  return summary;
}

export async function executeGroupRedraw(p: DrawActionParams & { readonly input: unknown }) {
  S.ExecuteRedrawRequestSchema.parse(p.input);
  const { groupId, authUser, randomInt, clock } = p;
  const res = await p.drawRepository.executeRedraw(groupId, authUser.uid, randomInt, clock.now());
  const summary = assertResponseSchema(S.DrawRoundSummarySchema, res, 'execute redraw');
  await notifyDrawParticipantsIfConfigured(p, summary.drawId, 'REDRAW_READY');
  return summary;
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
