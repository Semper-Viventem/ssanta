import type {
  ClaimWishlistDigestResult,
  DueWishlistDigestRef,
  WishlistDigestSweeperRepository,
} from '../../src/ports/wishlist-digest-sweeper-repository.js';

export class InMemoryWishlistDigestRepository implements WishlistDigestSweeperRepository {
  public dueRefs: DueWishlistDigestRef[] = [];
  public readonly claimResults = new Map<string, () => Promise<ClaimWishlistDigestResult>>();

  public setClaimResult(
    groupId: string,
    digestId: string,
    resolver: () => Promise<ClaimWishlistDigestResult>,
  ): void {
    this.claimResults.set(`${groupId}:${digestId}`, resolver);
  }

  public listDueWishlistDigests(
    _now: Date,
    limit: number,
  ): Promise<readonly DueWishlistDigestRef[]> {
    return Promise.resolve(this.dueRefs.slice(0, limit));
  }

  public claimDueWishlistDigest(
    groupId: string,
    digestId: string,
  ): Promise<ClaimWishlistDigestResult> {
    const resolver = this.claimResults.get(`${groupId}:${digestId}`);
    if (resolver === undefined) {
      return Promise.resolve({ outcome: 'skipped' });
    }
    return resolver();
  }
}
