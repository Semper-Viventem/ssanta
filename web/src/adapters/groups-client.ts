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

const CONFIRM_DELETE_BODY: S.DeleteGroupRequest = { confirmDelete: true };
const groupPath = (id: string): string => `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(id)}`;
const invitePath = (tok: string): string => `${S.INVITES_ENDPOINT_PATH}/${encodeURIComponent(tok)}`;

export interface GroupsApiClient {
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
  };
}
