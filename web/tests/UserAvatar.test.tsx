import * as S from '@ssanta/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createWebI18n } from '../src/adapters/i18n';
import { GroupMemberList } from '../src/ui/GroupMemberList';
import { MyAssignmentCard } from '../src/ui/MyAssignmentCard';
import { ProfileAvatarPreview } from '../src/ui/ProfileAvatarPreview';
import { UserAvatar, deriveInitials } from '../src/ui/UserAvatar';
import type { TranslateFn } from '../src/ui/types';

const VALID_UPLOADED_URL = '/api/v1/avatars/123e4567-e89b-42d3-a456-426614174000';
const SECOND_UPLOADED_URL = '/api/v1/avatars/987fcdeb-51a2-43d7-9b10-426614174999';
const GOOGLE_HTTPS_URL = 'https://lh3.googleusercontent.com/a/avatar-photo';
const TS = '2026-12-10T18:30:00.000Z';

const i18n = createWebI18n('en');
const tr: TranslateFn = (key, params) => (params ? i18n.t(key, params) : i18n.t(key));

describe('deriveInitials & UserAvatar rendering', () => {
  it('derives initials for Latin, Cyrillic, single-word, and blank display names', () => {
    expect(deriveInitials('Alice Wonderland')).toBe('AW');
    expect(deriveInitials('Иван Петров')).toBe('ИП');
    expect(deriveInitials('Santa')).toBe('S');
    expect(deriveInitials('  ')).toBe('?');
  });

  it('renders <img> with referrerPolicy="no-referrer" for https:// and uploaded UUIDv4 paths', () => {
    const { rerender } = render(
      <UserAvatar displayName="Alice Wonderland" avatarUrl={GOOGLE_HTTPS_URL} size="lg" />,
    );
    const googleImg = screen.getByRole('img', { name: 'Alice Wonderland' });
    expect(googleImg.tagName).toBe('IMG');
    expect(googleImg).toHaveAttribute('src', GOOGLE_HTTPS_URL);
    expect(googleImg).toHaveAttribute('referrerPolicy', 'no-referrer');
    expect(googleImg.className).toContain('h-16 w-16');

    rerender(
      <UserAvatar displayName="Alice Wonderland" avatarUrl={VALID_UPLOADED_URL} size="sm" />,
    );
    const uploadedImg = screen.getByRole('img', { name: 'Alice Wonderland' });
    expect(uploadedImg.tagName).toBe('IMG');
    expect(uploadedImg).toHaveAttribute('src', VALID_UPLOADED_URL);
    expect(uploadedImg).toHaveAttribute('referrerPolicy', 'no-referrer');
    expect(uploadedImg.className).toContain('h-10 w-10');
  });

  it('rejects unsafe or malformed avatar URLs and renders Festive Initials fallback', () => {
    const unsafeUrls = [
      'http://insecure.example.com/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,abc',
      '/api/v1/avatars/123E4567-E89B-42D3-A456-426614174000',
      '/api/v1/avatars/123e4567-e89b-12d3-a456-426614174000',
      '/api/v1/avatars/../../etc/passwd',
      `${VALID_UPLOADED_URL}.webp`,
    ];

    for (const badUrl of unsafeUrls) {
      const view = render(<UserAvatar displayName="Bob Frost" avatarUrl={badUrl} />);
      const fallback = screen.getByRole('img', { name: 'Bob Frost' });
      expect(fallback.tagName).toBe('DIV');
      expect(fallback).toHaveTextContent('BF');
      view.unmount();
    }
  });

  it('falls back on image error and resets immediately when avatarUrl changes to a new valid URL', () => {
    const { rerender } = render(
      <UserAvatar
        displayName="Carol Claus"
        avatarUrl={VALID_UPLOADED_URL}
        size="md"
        accent="giftee"
      />,
    );
    const brokenImg = screen.getByRole('img', { name: 'Carol Claus' });
    expect(brokenImg.tagName).toBe('IMG');
    expect(brokenImg.className).toContain('border-amber-200');

    fireEvent.error(brokenImg);
    const initials = screen.getByRole('img', { name: 'Carol Claus' });
    expect(initials.tagName).toBe('DIV');
    expect(initials).toHaveTextContent('CC');
    expect(initials.className).toContain('ring-amber-200');

    rerender(
      <UserAvatar
        displayName="Carol Claus"
        avatarUrl={SECOND_UPLOADED_URL}
        size="md"
        accent="giftee"
      />,
    );
    const recoveredImg = screen.getByRole('img', { name: 'Carol Claus' });
    expect(recoveredImg.tagName).toBe('IMG');
    expect(recoveredImg).toHaveAttribute('src', SECOND_UPLOADED_URL);
  });

  it('supports ariaLabel override and fallbackLabel for dual-name accessibility interop', () => {
    const { rerender } = render(
      <UserAvatar displayName="Boss" ariaLabel="Boss (Alice Wonderland)" avatarUrl={null} />,
    );
    const dual = screen.getByRole('img', { name: 'Boss (Alice Wonderland)' });
    expect(dual).toHaveTextContent('B');

    rerender(<ProfileAvatarPreview displayName="   " avatarUrl={null} t={tr} />);
    const fallback = screen.getByRole('img', {
      name: S.I18N_RESOURCES.en.translation.profile.displayNameLabel,
    });
    expect(fallback).toHaveTextContent('?');
  });
});

describe('GroupMemberList and MyAssignmentCard uploaded avatar delegation', () => {
  it('renders uploaded /api/v1/avatars/:uuid photos in GroupMemberList and MyAssignmentCard', () => {
    const member: S.GroupMember = {
      uid: 'u1',
      displayName: 'Alice Admin',
      adminLabel: null,
      avatarUrl: VALID_UPLOADED_URL,
      role: 'ADMIN',
      isParticipating: true,
      hasWishlist: null,
      joinedAt: TS,
    };
    const group: S.GroupDetail = {
      id: 'g1',
      name: 'Holiday Exchange',
      description: null,
      status: 'DRAWN',
      preArchiveStatus: null,
      budgetAmount: 50,
      budgetCurrency: 'USD',
      exchangeDate: '2026-12-25',
      createdAt: TS,
      updatedAt: TS,
      currentUser: { uid: 'u1', role: 'ADMIN', isParticipating: true },
      members: [member],
      participatingCount: 3,
      activeDrawRound: { drawId: 'd1', roundNumber: 1, drawnAt: TS },
      invite: null,
      wishlistReminder: null,
    };

    const listView = render(<GroupMemberList group={group} t={tr} />);
    const memberImg = screen.getByRole('img', { name: 'Alice Admin' });
    expect(memberImg.tagName).toBe('IMG');
    expect(memberImg).toHaveAttribute('src', VALID_UPLOADED_URL);
    expect(memberImg).toHaveAttribute('referrerPolicy', 'no-referrer');
    listView.unmount();

    render(
      <MyAssignmentCard
        group={group}
        assignmentState={{
          status: 'ready',
          assignment: {
            drawId: 'd1',
            roundNumber: 1,
            giftee: {
              uid: 'u2',
              displayName: 'Carol Claus',
              adminLabel: null,
              avatarUrl: SECOND_UPLOADED_URL,
            },
            gifteeWishlistSummary: { itemCount: 2, visibility: 'EVERYONE', updatedAt: TS },
            qaThreadId: 'qa-1',
          },
          errorKey: null,
          reload: () => undefined,
        }}
        t={tr}
      />,
    );
    const gifteeImg = screen.getByRole('img', { name: 'Carol Claus' });
    expect(gifteeImg.tagName).toBe('IMG');
    expect(gifteeImg).toHaveAttribute('src', SECOND_UPLOADED_URL);
    expect(gifteeImg).toHaveAttribute('referrerPolicy', 'no-referrer');
  });
});
