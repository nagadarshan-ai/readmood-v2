/**
 * Test-only, in-memory stand-in for the slice of the firebase-admin Firestore
 * API the server uses: collection/doc refs, get/set(merge)/update/delete/create,
 * `where` with == or >=, `limit`, transactions, batches and FieldValue.increment.
 *
 * Transactions apply their writes only after the callback resolves, like the
 * real thing, so a thrown HttpError leaves the store untouched.
 *
 * Pair it with a mock of 'firebase-admin/firestore' whose FieldValue.increment
 * returns `fakeIncrement(n)`.
 */
type Data = Record<string, unknown>;

const INC = Symbol('increment');
export const fakeIncrement = (n: number) => ({ [INC]: n });
const isInc = (v: unknown): v is { [INC]: number } => typeof v === 'object' && v !== null && INC in v;

function applyFields(base: Data, fields: Data): Data {
  const out: Data = { ...base };
  for (const [k, v] of Object.entries(fields)) out[k] = isInc(v) ? (Number(out[k]) || 0) + v[INC] : v;
  return out;
}

let autoId = 0;

export class FakeFirestore {
  readonly docs = new Map<string, Data>();

  collection(path: string) {
    return new FakeCollection(this, path);
  }

  batch() {
    const ops: Array<() => void> = [];
    const b = {
      set: (ref: FakeDoc, data: Data, opts?: { merge?: boolean }) => (ops.push(() => ref._set(data, opts)), b),
      update: (ref: FakeDoc, data: Data) => (ops.push(() => ref._update(data)), b),
      delete: (ref: FakeDoc) => (ops.push(() => ref._delete()), b),
      commit: async () => ops.splice(0).forEach((op) => op()),
    };
    return b;
  }

  async runTransaction<T>(fn: (tx: unknown) => Promise<T> | T): Promise<T> {
    const ops: Array<() => void> = [];
    const tx = {
      get: async (ref: FakeDoc | FakeQuery) => ref.get(),
      set: (ref: FakeDoc, data: Data, opts?: { merge?: boolean }) => (ops.push(() => ref._set(data, opts)), tx),
      update: (ref: FakeDoc, data: Data) => (ops.push(() => ref._update(data)), tx),
      create: (ref: FakeDoc, data: Data) => (ops.push(() => ref._create(data)), tx),
      delete: (ref: FakeDoc) => (ops.push(() => ref._delete()), tx),
    };
    const result = await fn(tx);
    ops.forEach((op) => op());
    return result;
  }

  /** All documents directly inside a collection path, for assertions. */
  dump(collectionPath: string): Record<string, Data> {
    const prefix = `${collectionPath}/`;
    return Object.fromEntries(
      [...this.docs].filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/')).map(([p, d]) => [p.slice(prefix.length), d])
    );
  }
}

class FakeQuery {
  constructor(
    protected store: FakeFirestore,
    readonly path: string,
    protected filters: Array<[string, '==' | '>=', unknown]> = [],
    protected max = Infinity
  ) {}

  where(field: string, op: string, value: unknown) {
    if (op !== '==' && op !== '>=') throw new Error(`FakeFirestore supports only == and >= (got ${op})`);
    return new FakeQuery(this.store, this.path, [...this.filters, [field, op, value]], this.max);
  }

  limit(n: number) {
    return new FakeQuery(this.store, this.path, this.filters, n);
  }

  async get() {
    const docs = Object.entries(this.store.dump(this.path))
      .filter(([, d]) => this.filters.every(([f, op, v]) => (op === '==' ? d[f] === v : (d[f] as string) >= (v as string))))
      .slice(0, this.max)
      .map(([id]) => new FakeDoc(this.store, `${this.path}/${id}`).snapshot());
    return { docs, size: docs.length, empty: docs.length === 0 };
  }
}

class FakeCollection extends FakeQuery {
  doc(id?: string) {
    return new FakeDoc(this.store, `${this.path}/${id ?? `auto${++autoId}`}`);
  }
}

export class FakeDoc {
  constructor(
    private store: FakeFirestore,
    readonly path: string
  ) {}

  get id() {
    return this.path.split('/').pop()!;
  }

  collection(name: string) {
    return new FakeCollection(this.store, `${this.path}/${name}`);
  }

  snapshot() {
    const data = this.store.docs.get(this.path);
    return { id: this.id, ref: this, exists: data !== undefined, data: () => (data ? structuredClone(data) : undefined) };
  }

  async get() {
    return this.snapshot();
  }
  async set(data: Data, opts?: { merge?: boolean }) {
    this._set(data, opts);
  }
  async update(data: Data) {
    this._update(data);
  }
  async create(data: Data) {
    this._create(data);
  }
  async delete() {
    this._delete();
  }

  _set(data: Data, opts?: { merge?: boolean }) {
    this.store.docs.set(this.path, applyFields(opts?.merge ? this.store.docs.get(this.path) || {} : {}, data));
  }
  _update(data: Data) {
    const cur = this.store.docs.get(this.path);
    if (!cur) throw Object.assign(new Error(`No document to update: ${this.path}`), { code: 5 });
    this.store.docs.set(this.path, applyFields(cur, data));
  }
  _create(data: Data) {
    if (this.store.docs.has(this.path)) throw Object.assign(new Error(`Already exists: ${this.path}`), { code: 6 });
    this._set(data);
  }
  _delete() {
    this.store.docs.delete(this.path);
  }
}
