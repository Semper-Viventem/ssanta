import * as S from '@ssanta/shared';
import {
  authenticatedJsonRequest,
  authenticatedNoContentRequest,
  type AuthenticatedHttpConfig,
  type HttpMethod,
  type IdTokenProvider,
  type LocaleProvider,
  type ResponseSchema,
} from './http-client';
import {
  createWishlistQaClientMethods,
  type JsonRequestFn,
  type WishlistQaApiClient,
} from './wishlist-qa-client';

const CONFIRM_DELETE_BODY: S.DeleteGroupRequest = { confirmDelete: true };
const CONFIRM_REDRAW_BODY: S.ExecuteRedrawRequest = { confirmRedraw: true };
const CONFIRM_SPOIL_BODY: S.DiscloseMatchGraphRequest = { confirmSpoilSurprise: true };
const groupPath = (id: string): string => `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(id)}`;
const invitePath = (tok: string): string => `${S.INVITES_ENDPOINT_PATH}/${encodeURIComponent(tok)}`;

export interface GroupsApiClient extends WishlistQaApiClient {
  listGroups(signal?: AbortSignal): Promise<S.ListGroupsResponse>;
  createGroup(
    input: S.CreateGroupRequestInput,
    signal?: AbortSignal,
  ): Promise<S.CreateGroupResponse>;
  getGroupDetail(groupId: string, signal?: AbortSignal): Promise<S.GroupDetail>;
  updateGroup(
    groupId: string,
    patch: S.UpdateGroupRequest,
    signal?: AbortSignal,
  ): Promise<S.GroupDetail>;
  archiveGroup(groupId: string, signal?: AbortSignal): Promise<S.ArchiveGroupResponse>;
  unarchiveGroup(groupId: string, signal?: AbortSignal): Promise<S.UnarchiveGroupResponse>;
  deleteGroup(groupId: string, signal?: AbortSignal): Promise<void>;
  getGroupInvite(groupId: string, signal?: AbortSignal): Promise<S.InviteCredentials>;
  updateGroupInviteSettings(
    groupId: string,
    input: S.UpdateInviteSettingsRequest,
    signal?: AbortSignal,
  ): Promise<S.UpdateInviteSettingsResponse>;
  rotateGroupInvite(groupId: string, signal?: AbortSignal): Promise<S.RotateInviteResponse>;
  revokeGroupInvite(groupId: string, signal?: AbortSignal): Promise<S.RevokeInviteResponse>;
  sendInviteEmails(
    groupId: string,
    input: S.SendInviteEmailsRequestInput,
    signal?: AbortSignal,
  ): Promise<S.SendInviteEmailsResponse>;
  getInvitePreview(token: string, signal?: AbortSignal): Promise<S.InvitePreview>;
  joinGroupByInvite(token: string, signal?: AbortSignal): Promise<S.JoinGroupResponse>;
  previewInviteByCode(code: string, signal?: AbortSignal): Promise<S.InvitePreview>;
  joinGroupByCode(code: string, signal?: AbortSignal): Promise<S.JoinGroupResponse>;
  updateAdminParticipation(
    groupId: string,
    input: S.UpdateAdminParticipationRequest,
    signal?: AbortSignal,
  ): Promise<S.UpdateAdminParticipationResponse>;
  leaveGroup(groupId: string, signal?: AbortSignal): Promise<void>;
  removeMember(
    groupId: string,
    memberUid: string,
    input?: S.RemoveMemberRequest,
    signal?: AbortSignal,
  ): Promise<S.RemoveMemberResponse>;
  updateMemberLabel(
    groupId: string,
    memberUid: string,
    input: S.UpdateMemberLabelRequestInput,
    signal?: AbortSignal,
  ): Promise<S.UpdateMemberLabelResponse>;
  listExclusions(groupId: string, signal?: AbortSignal): Promise<S.ListExclusionsResponse>;
  createExclusion(
    groupId: string,
    input: S.CreateExclusionRequestInput,
    signal?: AbortSignal,
  ): Promise<S.CreateExclusionResponse>;
  deleteExclusion(
    groupId: string,
    exclusionId: string,
    signal?: AbortSignal,
  ): Promise<S.DeleteExclusionResponse>;
  executeDraw(groupId: string, signal?: AbortSignal): Promise<S.DrawRoundSummary>;
  executeRedraw(groupId: string, signal?: AbortSignal): Promise<S.DrawRoundSummary>;
  getMyAssignment(groupId: string, signal?: AbortSignal): Promise<S.MyAssignmentResponse>;
  discloseMatchGraph(groupId: string, signal?: AbortSignal): Promise<S.DiscloseMatchGraphResponse>;
}

function createDrawClientMethods(json: JsonRequestFn) {
  const gp = groupPath;
  const ex = (id: string) => `${gp(id)}/exclusions`;
  return {
    listExclusions: (id: string, s?: AbortSignal) =>
      json('GET', ex(id), S.ListExclusionsResponseSchema, s),
    createExclusion: (id: string, i: S.CreateExclusionRequestInput, s?: AbortSignal) =>
      json('POST', ex(id), S.CreateExclusionResponseSchema, s, i),
    deleteExclusion: (id: string, eid: string, s?: AbortSignal) =>
      json('DELETE', `${ex(id)}/${encodeURIComponent(eid)}`, S.DeleteExclusionResponseSchema, s),
    executeDraw: (id: string, s?: AbortSignal) =>
      json('POST', `${gp(id)}/draw`, S.DrawRoundSummarySchema, s),
    executeRedraw: (id: string, s?: AbortSignal) =>
      json('POST', `${gp(id)}/redraw`, S.DrawRoundSummarySchema, s, CONFIRM_REDRAW_BODY),
    getMyAssignment: (id: string, s?: AbortSignal) =>
      json('GET', `${gp(id)}/my-assignment`, S.MyAssignmentResponseSchema, s),
    discloseMatchGraph: (id: string, s?: AbortSignal) =>
      json(
        'POST',
        `${gp(id)}/draw/disclose`,
        S.DiscloseMatchGraphResponseSchema,
        s,
        CONFIRM_SPOIL_BODY,
      ),
  };
}

export function createGroupsApiClient(
  getIdToken: IdTokenProvider,
  fetcher?: typeof fetch,
  getLocale?: LocaleProvider,
): GroupsApiClient {
  const cfg: AuthenticatedHttpConfig = { getIdToken, fetcher, getLocale };
  const json = <T>(
    method: HttpMethod,
    path: string,
    schema: ResponseSchema<T>,
    signal?: AbortSignal,
    body?: unknown,
  ): Promise<T> =>
    authenticatedJsonRequest(cfg, {
      method,
      path,
      schema,
      signal,
      ...(body !== undefined ? { body } : {}),
    });

  return {
    listGroups: (s) => json('GET', S.GROUPS_ENDPOINT_PATH, S.ListGroupsResponseSchema, s),
    createGroup: (inpt, s) =>
      json('POST', S.GROUPS_ENDPOINT_PATH, S.CreateGroupResponseSchema, s, inpt),
    getGroupDetail: (id, s) => json('GET', groupPath(id), S.GroupDetailSchema, s),
    updateGroup: (id, patch, s) => json('PATCH', groupPath(id), S.GroupDetailSchema, s, patch),
    archiveGroup: (id, s) =>
      json('POST', `${groupPath(id)}/archive`, S.ArchiveGroupResponseSchema, s),
    unarchiveGroup: (id, s) =>
      json('POST', `${groupPath(id)}/unarchive`, S.UnarchiveGroupResponseSchema, s),
    deleteGroup: (id, s) =>
      authenticatedNoContentRequest(cfg, {
        method: 'DELETE',
        path: groupPath(id),
        body: CONFIRM_DELETE_BODY,
        signal: s,
      }),
    getGroupInvite: (id, s) => json('GET', `${groupPath(id)}/invite`, S.InviteCredentialsSchema, s),
    updateGroupInviteSettings: (id, inpt, s) =>
      json('PATCH', `${groupPath(id)}/invite`, S.UpdateInviteSettingsResponseSchema, s, inpt),
    rotateGroupInvite: (id, s) =>
      json('POST', `${groupPath(id)}/invite/rotate`, S.RotateInviteResponseSchema, s),
    revokeGroupInvite: (id, s) =>
      json('DELETE', `${groupPath(id)}/invite`, S.RevokeInviteResponseSchema, s),
    sendInviteEmails: (id, inpt, s) =>
      json('POST', `${groupPath(id)}/invite/emails`, S.SendInviteEmailsResponseSchema, s, inpt),
    getInvitePreview: (tok, s) => json('GET', invitePath(tok), S.InvitePreviewSchema, s),
    joinGroupByInvite: (tok, s) =>
      json('POST', `${invitePath(tok)}/join`, S.JoinGroupResponseSchema, s),
    previewInviteByCode: (code, s) =>
      json('POST', S.INVITES_CODE_PREVIEW_ENDPOINT_PATH, S.InvitePreviewSchema, s, { code }),
    joinGroupByCode: (code, s) =>
      json('POST', S.INVITES_CODE_JOIN_ENDPOINT_PATH, S.JoinGroupResponseSchema, s, { code }),
    updateAdminParticipation: (id, inpt, s) =>
      json(
        'PATCH',
        `${groupPath(id)}/admin-participation`,
        S.UpdateAdminParticipationResponseSchema,
        s,
        inpt,
      ),
    leaveGroup: (id, s) =>
      authenticatedNoContentRequest(cfg, {
        method: 'POST',
        path: `${groupPath(id)}/leave`,
        signal: s,
      }),
    removeMember: (id, uid, inpt, s) =>
      json(
        'DELETE',
        `${groupPath(id)}/members/${encodeURIComponent(uid)}`,
        S.RemoveMemberResponseSchema,
        s,
        inpt,
      ),
    updateMemberLabel: (id, uid, inpt, s) =>
      json(
        'PATCH',
        `${groupPath(id)}/members/${encodeURIComponent(uid)}/label`,
        S.UpdateMemberLabelResponseSchema,
        s,
        inpt,
      ),
    ...createDrawClientMethods(json),
    ...createWishlistQaClientMethods(json, cfg),
  };
}
