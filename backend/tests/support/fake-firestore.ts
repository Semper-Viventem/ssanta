import type * as M from '../../src/adapters/firestore-group-mappers.js';

type Where = { readonly f: string; readonly op: M.FirestoreWhereOp; readonly v: unknown };
type Order = { readonly f: string; readonly dir: M.FirestoreOrderDirection };
type DocData = Record<string, unknown>;
type Write =
  | { readonly t: 'set' | 'update'; readonly p: string; readonly d: DocData }
  | { readonly t: 'delete'; readonly p: string };

export interface FakeDocRef extends M.DocRefLike<FakeDocRef, FakeQuery> {
  readonly kind?: 'doc';
}
export interface FakeQuery extends M.QueryLike<FakeDocRef, FakeQuery> {
  readonly kind?: 'query';
}
const [ORDER_BEFORE, ORDER_AFTER, ORDER_EQUAL] = [-1, 1, 0];
function toComparable(v: unknown): string | number {
  if (typeof v === 'number' || typeof v === 'string') return v;
  const ts = v as { toDate?: () => Date } | null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object' && ts && typeof ts.toDate === 'function')
    return ts.toDate().toISOString();
  return String(v ?? '');
}
type OrderedComparable =
  | { readonly kind: 'timestamp'; readonly value: number }
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'string'; readonly value: string };

function toOrderedComparable(v: unknown): OrderedComparable | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Number.isNaN(v) ? null : { kind: 'number', value: v };
  if (typeof v === 'string') return { kind: 'string', value: v };
  if (v instanceof Date) {
    const ms = v.getTime();
    return Number.isNaN(ms) ? null : { kind: 'timestamp', value: ms };
  }
  const ts = v as { toDate?: () => Date };
  if (typeof v === 'object' && typeof ts.toDate === 'function') {
    const ms = ts.toDate().getTime();
    return Number.isNaN(ms) ? null : { kind: 'timestamp', value: ms };
  }
  return null;
}

function matches(d: DocData, w: Where): boolean {
  if (w.op === '==') return d[w.f] === w.v;
  if (w.op === '<=') {
    const left = toOrderedComparable(d[w.f]);
    const right = toOrderedComparable(w.v);
    if (left === null || right === null || left.kind !== right.kind) return false;
    return left.value <= right.value;
  }
  return Array.isArray(d[w.f]) && (d[w.f] as unknown[]).includes(w.v);
}
const docIdOf = (path: string): string => path.split('/').at(-1) ?? '';
function compareEntries(
  [lp, l]: readonly [string, DocData],
  [rp, r]: readonly [string, DocData],
  orders: readonly Order[],
): number {
  for (const o of orders) {
    const [a, b] = [toComparable(l[o.f]), toComparable(r[o.f])];
    const dir = o.dir === 'desc' ? ORDER_BEFORE : ORDER_AFTER;
    if (a !== b) return (a < b ? ORDER_BEFORE : ORDER_AFTER) * dir;
  }
  const tieDir = orders.at(-1)?.dir === 'desc' ? ORDER_BEFORE : ORDER_AFTER;
  const [lId, rId] = [docIdOf(lp), docIdOf(rp)];
  return lId === rId ? ORDER_EQUAL : (lId < rId ? ORDER_BEFORE : ORDER_AFTER) * tieDir;
}
function sortEntries(entries: Array<readonly [string, DocData]>, orders: readonly Order[]) {
  if (orders.length === 0) return entries;
  return [...entries].sort((left, right) => compareEntries(left, right, orders));
}
function commitWrites(docs: Map<string, DocData>, writes: readonly Write[]): void {
  for (const w of writes) {
    if (w.t === 'set') docs.set(w.p, { ...w.d });
    else if (w.t === 'delete') docs.delete(w.p);
    else {
      const prev = docs.get(w.p);
      if (prev === undefined) throw new Error(`Missing doc: ${w.p}`);
      docs.set(w.p, { ...prev, ...w.d });
    }
  }
}

function createRefBuilders(docs: Map<string, DocData>) {
  const docSnap = (ref: FakeDocRef): M.DocSnap<FakeDocRef> => {
    const d = docs.get(ref.path);
    return { exists: d !== undefined, id: ref.id, ref, data: () => (d ? { ...d } : undefined) };
  };
  const makeDoc = (path: string): FakeDocRef => ({
    id: path.split('/').at(-1) ?? '',
    path,
    collection: (sub) => makeCol(`${path}/${sub}`),
    get: () => Promise.resolve(docSnap(makeDoc(path))),
  });
  const makeQuery = (
    match: (path: string) => boolean,
    wheres: readonly Where[] = [],
    orders: readonly Order[] = [],
    limitCount?: number,
    afterSnap?: M.DocSnap<FakeDocRef>,
  ): FakeQuery => ({
    where: (f, op, v) => makeQuery(match, [...wheres, { f, op, v }], orders, limitCount, afterSnap),
    orderBy: (f, dir = 'asc') =>
      makeQuery(match, wheres, [...orders, { f, dir }], limitCount, afterSnap),
    limit: (count) => makeQuery(match, wheres, orders, count, afterSnap),
    startAfter: (snapshot) => makeQuery(match, wheres, orders, limitCount, snapshot),
    get: () => {
      const filtered = [...docs.entries()].filter(
        ([p, d]) => match(p) && wheres.every((w) => matches(d, w)),
      );
      let rows = sortEntries(filtered, orders);
      if (afterSnap !== undefined) {
        const cursorData = afterSnap.data();
        if (cursorData !== undefined) {
          const cursorEntry: readonly [string, DocData] = [afterSnap.ref.path, cursorData];
          rows = rows.filter((entry) => compareEntries(entry, cursorEntry, orders) > ORDER_EQUAL);
        }
      }
      if (limitCount !== undefined) {
        rows = rows.slice(0, limitCount);
      }
      const snapDocs = rows.map(([p]) => docSnap(makeDoc(p)));
      return Promise.resolve({ empty: snapDocs.length === 0, docs: snapDocs });
    },
  });
  const makeCol = (colPath: string): FakeQuery & { doc(id: string): FakeDocRef } => {
    const pfx = `${colPath}/`;
    const q = makeQuery((p) => p.startsWith(pfx) && !p.slice(pfx.length).includes('/'));
    return Object.assign(q, { doc: (id: string) => makeDoc(`${colPath}/${id}`) });
  };
  return { docSnap, makeQuery, makeCol };
}

async function runStrictTx<T>(
  docs: Map<string, DocData>,
  fn: (tx: M.TxLike<FakeDocRef, FakeQuery>) => Promise<T>,
): Promise<T> {
  const writes: Write[] = [];
  let written = false;
  const push = (w: Write) => ((written = true), writes.push(w));
  const tx: M.TxLike<FakeDocRef, FakeQuery> = {
    get: ((t: FakeDocRef | FakeQuery) => {
      if (written) throw new Error('Firestore transactions require all reads before all writes');
      return t.get();
    }) as M.TxLike<FakeDocRef, FakeQuery>['get'],
    set: (ref, d) => push({ t: 'set', p: ref.path, d }),
    update: (ref, d) => push({ t: 'update', p: ref.path, d }),
    delete: (ref) => push({ t: 'delete', p: ref.path }),
  };
  const result = await fn(tx);
  commitWrites(docs, writes);
  return result;
}

export function createFakeFirestore() {
  const docs = new Map<string, DocData>();
  const recursiveDeletedPaths: string[] = [];
  let getAllCalls = 0;
  let nextPurgeError: Error | null = null;
  const { docSnap, makeQuery, makeCol } = createRefBuilders(docs);

  const client: M.GroupFirestoreClient<FakeDocRef, FakeQuery> = {
    collection: makeCol,
    collectionGroup: (id) => makeQuery((p) => p.split('/').at(-2) === id),
    getAll: (...refs) => {
      getAllCalls += 1;
      return refs.length === 0
        ? Promise.reject(new Error('getAll requires at least one ref'))
        : Promise.resolve(refs.map(docSnap));
    },
    runTransaction: (fn) => runStrictTx(docs, fn),
    recursiveDelete: (ref) => {
      recursiveDeletedPaths.push(ref.path);
      if (nextPurgeError !== null) {
        const err = nextPurgeError;
        nextPurgeError = null;
        return Promise.reject(err);
      }
      const pfx = `${ref.path}/`;
      for (const p of [...docs.keys()]) if (p === ref.path || p.startsWith(pfx)) docs.delete(p);
      return Promise.resolve();
    },
  };
  const failNextRecursiveDelete = (err: Error) => {
    nextPurgeError = err;
  };
  return {
    client,
    docs,
    recursiveDeletedPaths,
    getGetAllCalls: () => getAllCalls,
    failNextRecursiveDelete,
  };
}
