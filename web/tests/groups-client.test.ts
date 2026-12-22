import * as S from '@ssanta/shared';
import { describe, expect, it, vi } from 'vitest';
import { createGroupsApiClient } from '../src/adapters/groups-client';
import {
  ApiClientError,
  authenticatedJsonRequest,
  authenticatedNoContentRequest,
} from '../src/adapters/http-client';

const TS = '2026-12-10T18:00:00.000Z';
const INVITE_URL = 'https://ssanta.example/invite/tok';
const TOKEN = async () => 'jwt-token';
const jsonRes = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), headers ? { status, headers } : { status });
const noContent = () => new Response(null, { status: 204 });

const SCHED = { budgetAmount: 50, budgetCurrency: 'USD', exchangeDate: '2026-12-25' } as const;
const MEMBER: S.GroupMember = {
  uid: 'u_admin',
  displayName: 'Alice',
  adminLabel: null,
  avatarUrl: null,
  role: 'ADMIN',
  isParticipating: true,
  hasWishlist: null,
  joinedAt: TS,
};
const INV_META = {
  inviteEnabled: true,
  hasActiveToken: true,
  inviteEmailCount: 0,
  inviteEmailCap: 100,
};
const DETAIL: S.GroupDetail = {
  id: 'grp_1',
  name: 'Winter Exchange',
  description: 'Cozy gifts',
  status: 'OPEN',
  preArchiveStatus: null,
  ...SCHED,
  createdAt: TS,
  updatedAt: TS,
  currentUser: { uid: 'u_admin', role: 'ADMIN', isParticipating: true },
  members: [MEMBER],
  participatingCount: 1,
  activeDrawRound: null,
  invite: INV_META,
  wishlistReminder: null,
};
const FX = {
  list: {
    groups: [
      {
        id: 'grp_1',
        name: 'Winter Exchange',
        status: 'OPEN',
        role: 'ADMIN',
        isParticipating: true,
        memberCount: 1,
        ...SCHED,
        hasActiveAssignment: false,
      },
    ],
  } satisfies S.ListGroupsResponse,
  create: {
    group: DETAIL,
    inviteToken: 'tok',
    inviteUrl: INVITE_URL,
    inviteCode: 'K9M4-X7P2',
  } satisfies S.CreateGroupResponse,
  archive: {
    id: 'grp_1',
    status: 'ARCHIVED',
    preArchiveStatus: 'OPEN',
    updatedAt: TS,
  } satisfies S.ArchiveGroupResponse,
  unarchive: {
    id: 'grp_1',
    status: 'OPEN',
    preArchiveStatus: null,
    updatedAt: TS,
  } satisfies S.UnarchiveGroupResponse,
  invite: {
    ...INV_META,
    inviteToken: 'tok',
    inviteUrl: INVITE_URL,
    inviteCode: 'K9M4-X7P2',
  } satisfies S.InviteCredentials,
  settings: {
    groupId: 'grp_1',
    status: 'REDRAW_REQUIRED',
    inviteEnabled: true,
    hasActiveToken: true,
    inviteToken: 'tok',
    inviteUrl: INVITE_URL,
    inviteCode: 'K9M4-X7P2',
  } satisfies S.UpdateInviteSettingsResponse,
  rotate: {
    inviteToken: 'tok',
    inviteUrl: INVITE_URL,
    inviteCode: 'K9M4-X7P2',
    inviteEnabled: true,
    rotatedAt: TS,
  } satisfies S.RotateInviteResponse,
  revoke: {
    groupId: 'grp_1',
    inviteEnabled: false,
    hasActiveToken: false,
  } satisfies S.RevokeInviteResponse,
  preview: {
    groupId: 'grp_1',
    name: 'Winter Exchange',
    organizerDisplayName: 'Alice',
    ...SCHED,
    description: null,
    status: 'OPEN',
    inviteEnabled: true,
    alreadyMember: false,
    canJoin: true,
  } satisfies S.InvitePreview,
  join: { groupId: 'grp_1', joined: true, alreadyMember: false } satisfies S.JoinGroupResponse,
  adminPart: {
    groupId: 'grp_1',
    status: 'OPEN',
    isParticipating: false,
    participatingCount: 3,
    removedExclusionsCount: 1,
  } satisfies S.UpdateAdminParticipationResponse,
  remove: {
    groupId: 'grp_1',
    removedUid: 'u_bob',
    status: 'REDRAW_REQUIRED',
    participatingCount: 3,
    removedExclusionsCount: 2,
  } satisfies S.RemoveMemberResponse,
};
const FEAS = {
  feasible: true,
  participatingCount: 4,
  minRequired: 3,
  reasonCode: null,
  diagnostic: null,
} satisfies S.FeasibilitySummary;
const mkExc = (id: string, sourceUid: string, targetUid: string, direction: S.ExclusionDirection) =>
  ({ id, sourceUid, targetUid, direction, createdAt: TS }) satisfies S.ExclusionRule;
const M3 = {
  excList: { exclusions: [mkExc('exc_1', 'u_a', 'u_b', 'BIDIRECTIONAL')], feasibility: FEAS },
  excAdd: { exclusion: mkExc('exc_2', 'u_b', 'u_c', 'ONE_WAY'), feasibility: FEAS },
  excDel: { deletedId: 'exc_2', feasibility: FEAS },
  draw: {
    drawId: 'drw_1',
    roundNumber: 1,
    status: 'DRAWN' as const,
    participatingCount: 4,
    inviteEnabled: false as const,
    drawnAt: TS,
  },
  asg: {
    drawId: 'drw_1',
    roundNumber: 1,
    giftee: {
      uid: 'u_b',
      displayName: 'Bob',
      adminLabel: null,
      avatarUrl: 'https://cdn.example/bob.png',
    },
    gifteeWishlistSummary: null,
    qaThreadId: 'thr_1',
  },
  graph: {
    drawId: 'drw_1',
    roundNumber: 1,
    pairs: [
      {
        giver: { uid: 'u_a', displayName: 'Alice', adminLabel: null },
        receiver: { uid: 'u_b', displayName: 'Bob', adminLabel: null },
      },
    ],
  },
};

function makeRecorder(responses: readonly Response[]) {
  let idx = 0;
  const calls: Array<{ readonly url: string; readonly init: RequestInit | undefined }> = [];
  const fetcher: typeof fetch = vi.fn(async (input, init) => {
    calls.push({ url: typeof input === 'string' ? input : String(input), init });
    const res = responses[idx++];
    if (!res) throw new Error('Unexpected fetch call');
    return res;
  });
  return { fetcher, calls };
}

describe('http-client transport, headers, 204, auth, and abort handling', () => {
  it('sends Bearer/Accept-Language, omits Content-Type without body, and handles 204', async () => {
    const { fetcher, calls } = makeRecorder([jsonRes({ ok: true }), noContent()]);
    const cfg = { getIdToken: TOKEN, fetcher, getLocale: () => 'ru' as const };
    const schema = {
      safeParse: (d: unknown) =>
        typeof d === 'object' && d !== null && 'ok' in d
          ? ({ success: true, data: d as { ok: boolean } } as const)
          : ({ success: false } as const),
    };
    expect(await authenticatedJsonRequest(cfg, { method: 'GET', path: '/a', schema })).toEqual({
      ok: true,
    });
    expect(calls[0]?.init?.headers).toEqual({
      Accept: 'application/json',
      Authorization: 'Bearer jwt-token',
      'Accept-Language': 'ru',
    });
    expect(calls[0]?.init?.body).toBeUndefined();
    await expect(
      authenticatedNoContentRequest(cfg, { method: 'POST', path: '/b' }),
    ).resolves.toBeUndefined();
    expect(calls[1]?.init?.headers).not.toHaveProperty('Content-Type');
  });

  it('rejects 401 when token is blank without calling fetch and forwards AbortSignal', async () => {
    const spy = vi.fn<typeof fetch>();
    await expect(
      authenticatedNoContentRequest(
        { getIdToken: async () => '  ', fetcher: spy },
        { method: 'POST', path: '/x' },
      ),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNAUTHENTICATED',
      messageKey: 'errors.unauthenticated',
    });
    expect(spy).not.toHaveBeenCalled();

    const ctrl = new AbortController();
    ctrl.abort();
    const abortFetch: typeof fetch = vi.fn(async (_u, init) => {
      expect(init?.signal?.aborted).toBe(true);
      return noContent();
    });
    await authenticatedNoContentRequest(
      { getIdToken: TOKEN, fetcher: abortFetch },
      { method: 'POST', path: '/x', signal: ctrl.signal },
    );
    expect(abortFetch).toHaveBeenCalledTimes(1);
  });
});

describe('http-client error envelopes, Retry-After, and malformed payloads', () => {
  it('parses Retry-After on 429, falls back on non-JSON, and rejects invalid/204 JSON', async () => {
    const rateEnv = { error: { code: 'RATE_LIMITED', messageKey: 'errors.rateLimited' } };
    const { fetcher } = makeRecorder([
      jsonRes(rateEnv, 429, { 'Retry-After': '45' }),
      jsonRes(rateEnv, 429, { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }),
      new Response('bad gateway', { status: 502, headers: { 'Retry-After': '12' } }),
      new Response('not-json', { status: 200 }),
      jsonRes({ wrong: true }, 200),
      noContent(),
    ]);
    const cfg = { getIdToken: TOKEN, fetcher };
    const failSchema = { safeParse: () => ({ success: false }) as const };

    await expect(
      authenticatedJsonRequest(cfg, { method: 'GET', path: '/1', schema: failSchema }),
    ).rejects.toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      messageKey: 'errors.rateLimited',
      retryAfterSeconds: 45,
    });
    const httpDateErr = await authenticatedJsonRequest(cfg, {
      method: 'GET',
      path: '/2',
      schema: failSchema,
    }).catch((e: unknown) => e);
    expect(httpDateErr).toBeInstanceOf(ApiClientError);
    expect((httpDateErr as ApiClientError).retryAfterSeconds).toBeUndefined();

    await expect(
      authenticatedJsonRequest(cfg, { method: 'GET', path: '/3', schema: failSchema }),
    ).rejects.toMatchObject({
      statusCode: 502,
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
      retryAfterSeconds: 12,
    });
    for (const path of ['/4', '/5', '/6']) {
      await expect(
        authenticatedJsonRequest(cfg, { method: 'GET', path, schema: failSchema }),
      ).rejects.toMatchObject({ code: 'INTERNAL_ERROR', messageKey: 'common.unexpectedError' });
    }
  });
});

describe('GroupsApiClient lifecycle endpoints (1-7)', () => {
  it('sends exact methods, URL encoding, bodies, and validates schemas', async () => {
    const { fetcher, calls } = makeRecorder([
      jsonRes(FX.list),
      jsonRes(FX.create, 201),
      jsonRes(DETAIL),
      jsonRes(DETAIL),
      jsonRes(FX.archive),
      jsonRes(FX.unarchive),
      noContent(),
    ]);
    const api = createGroupsApiClient(TOKEN, fetcher);
    const gid = 'grp/a b';
    const base = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}`;

    expect(await api.listGroups()).toEqual(FX.list);
    expect(await api.createGroup({ name: 'Winter Exchange', isParticipating: true })).toEqual(
      FX.create,
    );
    expect(await api.getGroupDetail(gid)).toEqual(DETAIL);
    expect(await api.updateGroup(gid, { name: 'Updated' })).toEqual(DETAIL);
    expect(await api.archiveGroup(gid)).toEqual(FX.archive);
    expect(await api.unarchiveGroup(gid)).toEqual(FX.unarchive);
    await expect(api.deleteGroup(gid)).resolves.toBeUndefined();

    expect(calls.map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['GET', S.GROUPS_ENDPOINT_PATH, undefined],
      [
        'POST',
        S.GROUPS_ENDPOINT_PATH,
        JSON.stringify({ name: 'Winter Exchange', isParticipating: true }),
      ],
      ['GET', base, undefined],
      ['PATCH', base, JSON.stringify({ name: 'Updated' })],
      ['POST', `${base}/archive`, undefined],
      ['POST', `${base}/unarchive`, undefined],
      ['DELETE', base, JSON.stringify({ confirmDelete: true })],
    ]);
    expect(calls[4]?.init?.headers).not.toHaveProperty('Content-Type');
    expect(calls[6]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
  });
});

describe('GroupsApiClient invite and member endpoints (8-16)', () => {
  it('sends exact methods, URL encoding, bodies, and validates schemas', async () => {
    const { fetcher, calls } = makeRecorder([
      jsonRes(FX.invite),
      jsonRes(FX.settings),
      jsonRes(FX.rotate),
      jsonRes(FX.revoke),
      jsonRes(FX.preview),
      jsonRes(FX.join, 201),
      jsonRes(FX.adminPart),
      noContent(),
      jsonRes(FX.remove),
      jsonRes(FX.remove),
    ]);
    const api = createGroupsApiClient(TOKEN, fetcher);
    const [gid, uid, tok] = ['grp/1', 'usr/bob+1', 'tok/x+y'];
    const gUrl = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}`;
    const tUrl = `${S.INVITES_ENDPOINT_PATH}/${encodeURIComponent(tok)}`;
    const mUrl = `${gUrl}/members/${encodeURIComponent(uid)}`;

    expect(await api.getGroupInvite(gid)).toEqual(FX.invite);
    expect(
      await api.updateGroupInviteSettings(gid, {
        inviteEnabled: true,
        confirmRedrawRequired: true,
      }),
    ).toEqual(FX.settings);
    expect(await api.rotateGroupInvite(gid)).toEqual(FX.rotate);
    expect(await api.revokeGroupInvite(gid)).toEqual(FX.revoke);
    expect(await api.getInvitePreview(tok)).toEqual(FX.preview);
    expect(await api.joinGroupByInvite(tok)).toEqual(FX.join);
    expect(await api.updateAdminParticipation(gid, { isParticipating: false })).toEqual(
      FX.adminPart,
    );
    await expect(api.leaveGroup(gid)).resolves.toBeUndefined();
    expect(await api.removeMember(gid, uid)).toEqual(FX.remove);
    expect(await api.removeMember(gid, uid, { confirmRedrawRequired: true })).toEqual(FX.remove);

    expect(calls.map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['GET', `${gUrl}/invite`, undefined],
      [
        'PATCH',
        `${gUrl}/invite`,
        JSON.stringify({ inviteEnabled: true, confirmRedrawRequired: true }),
      ],
      ['POST', `${gUrl}/invite/rotate`, undefined],
      ['DELETE', `${gUrl}/invite`, undefined],
      ['GET', tUrl, undefined],
      ['POST', `${tUrl}/join`, undefined],
      ['PATCH', `${gUrl}/admin-participation`, JSON.stringify({ isParticipating: false })],
      ['POST', `${gUrl}/leave`, undefined],
      ['DELETE', mUrl, undefined],
      ['DELETE', mUrl, JSON.stringify({ confirmRedrawRequired: true })],
    ]);
    expect(calls[3]?.init?.headers).not.toHaveProperty('Content-Type');
    expect(calls[8]?.init?.headers).not.toHaveProperty('Content-Type');
    expect(calls[9]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
  });
});

describe('GroupsApiClient invite code endpoints (17-18)', () => {
  it('posts invite code preview and join payloads, forwards AbortSignal, and validates schemas', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const { fetcher, calls } = makeRecorder([
      jsonRes(FX.preview),
      jsonRes(FX.join, 201),
      jsonRes({ invalid: true }),
    ]);
    const api = createGroupsApiClient(TOKEN, fetcher);

    expect(await api.previewInviteByCode('K9M4-X7P2', ctrl.signal)).toEqual(FX.preview);
    expect(await api.joinGroupByCode('K9M4-X7P2', ctrl.signal)).toEqual(FX.join);
    await expect(api.previewInviteByCode('K9M4-X7P2')).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
    });

    expect(calls.slice(0, 2).map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['POST', S.INVITES_CODE_PREVIEW_ENDPOINT_PATH, JSON.stringify({ code: 'K9M4-X7P2' })],
      ['POST', S.INVITES_CODE_JOIN_ENDPOINT_PATH, JSON.stringify({ code: 'K9M4-X7P2' })],
    ]);
    expect(calls[0]?.init?.signal?.aborted).toBe(true);
    expect(calls[1]?.init?.signal?.aborted).toBe(true);
    expect(calls[2]?.init?.signal?.aborted).toBe(false);
    expect(calls[0]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
    expect(calls[1]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
  });
});

describe('GroupsApiClient M3 endpoints (19-25)', () => {
  it('sends exact methods, URL encoding, bodies, AbortSignal, and validates M3 schemas', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const { fetcher, calls } = makeRecorder([
      jsonRes(M3.excList),
      jsonRes(M3.excAdd, 201),
      jsonRes(M3.excDel),
      jsonRes(M3.draw, 201),
      jsonRes(M3.draw, 201),
      jsonRes(M3.asg),
      jsonRes(M3.graph),
      jsonRes({ invalid: true }),
    ]);
    const api = createGroupsApiClient(TOKEN, fetcher);
    const [gid, eid] = ['grp/m3 1', 'exc/a+b'];
    const gUrl = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}`;
    const oneWay = { sourceUid: 'u_b', targetUid: 'u_c', direction: 'ONE_WAY' as const };
    expect(await api.listExclusions(gid, ctrl.signal)).toEqual(M3.excList);
    expect(await api.createExclusion(gid, oneWay)).toEqual(M3.excAdd);
    expect(await api.deleteExclusion(gid, eid)).toEqual(M3.excDel);
    expect(await api.executeDraw(gid)).toEqual(M3.draw);
    expect(await api.executeRedraw(gid)).toEqual(M3.draw);
    expect(await api.getMyAssignment(gid, ctrl.signal)).toEqual(M3.asg);
    expect(await api.discloseMatchGraph(gid)).toEqual(M3.graph);
    await expect(api.getMyAssignment(gid)).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(calls.slice(0, 7).map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['GET', `${gUrl}/exclusions`, undefined],
      ['POST', `${gUrl}/exclusions`, JSON.stringify(oneWay)],
      ['DELETE', `${gUrl}/exclusions/${encodeURIComponent(eid)}`, undefined],
      ['POST', `${gUrl}/draw`, undefined],
      ['POST', `${gUrl}/redraw`, JSON.stringify({ confirmRedraw: true })],
      ['GET', `${gUrl}/my-assignment`, undefined],
      ['POST', `${gUrl}/draw/disclose`, JSON.stringify({ confirmSpoilSurprise: true })],
    ]);
    expect([calls[0]?.init?.signal?.aborted, calls[5]?.init?.signal?.aborted]).toEqual([
      true,
      true,
    ]);
    expect(calls[2]?.init?.headers).not.toHaveProperty('Content-Type');
    expect(calls[3]?.init?.headers).not.toHaveProperty('Content-Type');
    expect(calls[4]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
    expect(calls[6]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
  });
});

describe('GroupsApiClient M5 invite emails endpoint', () => {
  it('posts invite email batches, encodes groupId, forwards AbortSignal, and validates schema', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const okRes: S.SendInviteEmailsResponse = {
      sentCount: 2,
      inviteEmailCount: 5,
      inviteEmailCap: 100,
    };
    const { fetcher, calls } = makeRecorder([jsonRes(okRes), jsonRes({ invalid: true })]);
    const api = createGroupsApiClient(TOKEN, fetcher);
    const gid = 'grp/m5 1';
    const payload: S.SendInviteEmailsRequestInput = {
      emails: ['alice@example.com', 'bob@example.com'],
    };

    expect(await api.sendInviteEmails(gid, payload, ctrl.signal)).toEqual(okRes);
    await expect(api.sendInviteEmails(gid, payload)).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
    });

    const expectedUrl = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}/invite/emails`;
    expect(calls[0]?.init?.method).toBe('POST');
    expect(calls[0]?.url).toBe(expectedUrl);
    expect(calls[0]?.init?.body).toBe(JSON.stringify(payload));
    expect(calls[0]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
    expect(calls[0]?.init?.signal?.aborted).toBe(true);
    expect(calls[1]?.init?.signal?.aborted).toBe(false);
  });
});

describe('GroupsApiClient Feature 009 member label endpoint', () => {
  it('patches member label with URL encoding, AbortSignal, and UpdateMemberLabelResponseSchema validation', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const labeled: S.UpdateMemberLabelResponse = {
      member: { ...MEMBER, uid: 'usr/bob+1', displayName: 'Bob', adminLabel: 'Alexey Petrov' },
    };
    const cleared: S.UpdateMemberLabelResponse = {
      member: { ...MEMBER, uid: 'usr/bob+1', displayName: 'Bob', adminLabel: null },
    };
    const { fetcher, calls } = makeRecorder([
      jsonRes(labeled),
      jsonRes(cleared),
      jsonRes({ invalid: true }),
    ]);
    const api = createGroupsApiClient(TOKEN, fetcher);
    const [gid, uid] = ['grp/m6 1', 'usr/bob+1'];

    expect(
      await api.updateMemberLabel(gid, uid, { adminLabel: 'Alexey Petrov' }, ctrl.signal),
    ).toEqual(labeled);
    expect(await api.updateMemberLabel(gid, uid, { adminLabel: null })).toEqual(cleared);
    await expect(api.updateMemberLabel(gid, uid, { adminLabel: 'Test' })).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      messageKey: 'common.unexpectedError',
    });

    const expectedUrl = `${S.GROUPS_ENDPOINT_PATH}/${encodeURIComponent(gid)}/members/${encodeURIComponent(uid)}/label`;
    expect(calls.slice(0, 2).map((c) => [c.init?.method, c.url, c.init?.body])).toEqual([
      ['PATCH', expectedUrl, JSON.stringify({ adminLabel: 'Alexey Petrov' })],
      ['PATCH', expectedUrl, JSON.stringify({ adminLabel: null })],
    ]);
    expect(calls[0]?.init?.headers).toHaveProperty('Content-Type', 'application/json');
    expect(calls[0]?.init?.signal?.aborted).toBe(true);
    expect(calls[1]?.init?.signal?.aborted).toBe(false);
  });
});
