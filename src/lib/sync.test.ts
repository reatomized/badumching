/**
 * Two simulated devices sharing one fake Supabase backend, driving the real sync engine and store.
 * The fake speaks just enough PostgREST and Realtime for sync.ts: row filters (including the
 * `data->>updatedAt` compare-and-set), inserts with duplicate-key errors, change events (bare ones
 * when the row is "too big"), an offline switch, and a dead-Realtime switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppData, Block, DayKey } from './types'

interface Row {
  user_id: string
  data: AppData
  updated_at: string
}

const H = vi.hoisted(() => {
  const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T
  interface Channel {
    uid: string
    cb: ((payload: unknown) => void) | null
    on: (ev: string, filter: { filter: string }, cb: (payload: unknown) => void) => Channel
    subscribe: (statusCb?: (status: string) => void) => Channel
  }
  interface Client {
    name: string
    session: { user: { id: string; email: string } } | null
    authCb: ((event: string, session: unknown) => void) | null
    channels: Set<Channel>
    auth: unknown
    from: (table: string) => unknown
    channel: (name: string) => Channel
    removeChannel: (ch: Channel) => Promise<void>
  }
  const backend = {
    rows: new Map<string, Row>(),
    offline: false,
    /** Realtime sends bare events, as it does for rows over 1 MiB. */
    big: false,
    /** Realtime delivers nothing at all. */
    realtimeDown: false,
    writes: 0,
    clients: new Map<string, Client>(),
    emit(uid: string, eventType: string, row: Row) {
      if (backend.realtimeDown) return
      for (const c of backend.clients.values()) {
        for (const ch of c.channels) {
          if (ch.uid !== uid || !ch.cb) continue
          const payload = { eventType, new: backend.big ? { user_id: uid } : clone(row) }
          setTimeout(() => ch.cb?.(payload), 0)
        }
      }
    },
    reset() {
      backend.rows.clear()
      backend.offline = false
      backend.big = false
      backend.realtimeDown = false
      backend.writes = 0
      backend.clients.clear()
    },
  }

  let current = 'A'
  const stores = new Map<string, Map<string, string>>()
  const bucket = () => {
    let m = stores.get(current)
    if (!m) stores.set(current, (m = new Map()))
    return m
  }
  const localStorage = {
    getItem: (k: string) => bucket().get(k) ?? null,
    setItem: (k: string, v: string) => void bucket().set(k, String(v)),
    removeItem: (k: string) => void bucket().delete(k),
    clear: () => bucket().clear(),
  }

  const tick = () => new Promise<void>((r) => setTimeout(r, 0))

  function builder() {
    type Filter = [string, 'eq' | 'is', unknown]
    const q = {
      op: 'select' as 'select' | 'update' | 'insert',
      cols: '',
      filters: [] as Filter[],
      row: null as Partial<Row> | null,
      single: false,
      select(cols: string) {
        if (q.op === 'select') q.cols = cols
        return q
      },
      eq(col: string, v: unknown) {
        q.filters.push([col, 'eq', v])
        return q
      },
      is(col: string, v: unknown) {
        q.filters.push([col, 'is', v])
        return q
      },
      update(row: Partial<Row>) {
        q.op = 'update'
        q.row = row
        return q
      },
      insert(row: Partial<Row>) {
        q.op = 'insert'
        q.row = row
        return q
      },
      maybeSingle() {
        q.single = true
        return q
      },
      then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
        return exec().then(res, rej)
      },
    }
    const value = (r: Row, col: string) =>
      col === 'user_id' ? r.user_id : col === 'data->>updatedAt' ? (r.data.updatedAt == null ? null : String(r.data.updatedAt)) : undefined
    async function exec(): Promise<unknown> {
      await tick()
      if (backend.offline) return { data: null, error: { message: 'Failed to fetch', code: '' } }
      const rows = [...backend.rows.values()].filter((r) => q.filters.every(([col, , v]) => value(r, col) === v))
      if (q.op === 'select') {
        const project = (r: Row) =>
          q.cols === 'data'
            ? { data: clone(r.data) }
            : q.cols === 'data->>updatedAt'
              ? { updatedAt: value(r, 'data->>updatedAt') }
              : clone(r)
        const out = rows.map(project)
        return q.single ? { data: out[0] ?? null, error: null } : { data: out, error: null }
      }
      if (q.op === 'update') {
        backend.writes++
        for (const r of rows) {
          const next = { ...r, ...clone(q.row!) } as Row
          backend.rows.set(r.user_id, next)
          backend.emit(r.user_id, 'UPDATE', next)
        }
        return { data: rows.map((r) => ({ user_id: r.user_id })), error: null }
      }
      backend.writes++
      const row = clone(q.row!) as Row
      if (backend.rows.has(row.user_id)) return { data: null, error: { code: '23505', message: 'duplicate key' } }
      backend.rows.set(row.user_id, row)
      backend.emit(row.user_id, 'INSERT', row)
      return { data: null, error: null }
    }
    return q
  }

  function makeClient(name: string): Client {
    const client: Client = {
      name,
      session: null,
      authCb: null,
      channels: new Set(),
      auth: {
        onAuthStateChange(cb: (event: string, session: unknown) => void) {
          client.authCb = cb
          return { data: { subscription: { unsubscribe() {} } } }
        },
        async getSession() {
          return { data: { session: client.session } }
        },
        async signOut() {
          client.session = null
          client.authCb?.('SIGNED_OUT', null)
        },
      },
      from: () => builder(),
      channel() {
        const ch: Channel = {
          uid: '',
          cb: null,
          on(_ev, filter, cb) {
            ch.uid = filter.filter.replace('user_id=eq.', '')
            ch.cb = cb
            return ch
          },
          subscribe(statusCb) {
            client.channels.add(ch)
            setTimeout(() => statusCb?.('SUBSCRIBED'), 0)
            return ch
          },
        }
        return ch
      },
      async removeChannel(ch) {
        client.channels.delete(ch)
      },
    }
    return client
  }
  /** Each simulated device gets its own client; the mocked module hands calls to the current device's. */
  function clientFor(name: string): Client {
    let c = backend.clients.get(name)
    if (!c) backend.clients.set(name, (c = makeClient(name)))
    return c
  }
  const now = () => clientFor(current)
  const proxy = {
    auth: {
      onAuthStateChange: (cb: (event: string, session: unknown) => void) =>
        (now().auth as { onAuthStateChange: (cb: unknown) => unknown }).onAuthStateChange(cb),
      getSession: () => (now().auth as { getSession: () => unknown }).getSession(),
      signOut: () => (now().auth as { signOut: () => unknown }).signOut(),
    },
    from: (table: string) => now().from(table),
    channel: (name: string) => now().channel(name),
    removeChannel: (ch: Channel) => now().removeChannel(ch),
  }

  return {
    backend,
    clientFor,
    proxy,
    localStorage,
    setCurrent: (n: string) => void (current = n),
    getCurrent: () => current,
  }
})

vi.mock('./supabase', () => ({ supabase: H.proxy, openedFromSignInLink: false, signInLinkError: null }))
vi.mock('./covers', () => ({
  isDataUrl: (s: unknown) => typeof s === 'string' && s.startsWith('data:'),
  migrateCovers: async () => null,
  withoutEmbeddedImages: (d: unknown) => d,
}))

type StoreModule = typeof import('./store')
type SyncModule = typeof import('./sync')
interface Device {
  name: string
  client: ReturnType<typeof H.clientFor>
  store: StoreModule
  sync: SyncModule
}

const UID = 'u1'
const winListeners = new Map<string, Array<() => void>>()
const docListeners = new Map<string, Array<() => void>>()
const listen = (map: Map<string, Array<() => void>>) => (type: string, cb: () => void) => {
  map.set(type, [...(map.get(type) ?? []), cb])
}
const fire = (map: Map<string, Array<() => void>>, type: string) => map.get(type)?.forEach((cb) => cb())
const fakeDocument = { hidden: false, addEventListener: listen(docListeners) }
const fakeWindow = {
  setTimeout: (...a: Parameters<typeof setTimeout>) => globalThis.setTimeout(...a),
  clearTimeout: (...a: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...a),
  setInterval: (...a: Parameters<typeof setInterval>) => globalThis.setInterval(...a),
  clearInterval: (...a: Parameters<typeof clearInterval>) => globalThis.clearInterval(...a),
  addEventListener: listen(winListeners),
}
const fakeNavigator = { onLine: true }

const todo = (id: string, text: string): Block => ({ id, type: 'todo', text, done: false })

async function boot(name: string, initial?: (d: AppData) => AppData): Promise<Device> {
  H.setCurrent(name)
  vi.resetModules()
  const store: StoreModule = await import('./store')
  if (initial) store.useStore.setState({ data: initial(store.defaultData()) })
  const sync: SyncModule = await import('./sync')
  const client = H.clientFor(name)
  sync.startSync()
  return { name, client, store, sync }
}

/** Let timers, pushes (800 ms) and fake network round-trips run. */
const settle = (ms = 2000) => vi.advanceTimersByTimeAsync(ms)

async function signIn(d: Device) {
  H.setCurrent(d.name)
  d.client.session = { user: { id: UID, email: 'me@example.com' } }
  d.client.authCb?.('SIGNED_IN', d.client.session)
  await settle()
}

const local = (d: Device) => d.store.useStore.getState().data
const cloud = () => H.backend.rows.get(UID)!.data
const dayIds = (doc: AppData, day: DayKey) => doc.week.days[day].map((b) => b.id)
const status = (d: Device) => d.sync.useSync.getState()

/** An edit on a device, the way the store makes them: a new document with a fresh stamp. */
async function edit(d: Device, fn: (doc: AppData) => AppData) {
  H.setCurrent(d.name)
  const s = d.store.useStore.getState()
  s.replaceData({ ...fn(s.data), updatedAt: Date.now() })
  await settle()
}
const withBlock = (day: DayKey, b: Block) => (doc: AppData) => ({
  ...doc,
  week: { ...doc.week, days: { ...doc.week.days, [day]: [...doc.week.days[day], b] } },
})

beforeEach(() => {
  vi.useFakeTimers()
  H.backend.reset()
  vi.stubGlobal('window', fakeWindow)
  vi.stubGlobal('document', fakeDocument)
  vi.stubGlobal('navigator', fakeNavigator)
  vi.stubGlobal('localStorage', H.localStorage)
  fakeDocument.hidden = false
  fakeNavigator.onLine = true
  winListeners.clear()
  docListeners.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('sync between two devices', () => {
  it('seeds the cloud from the first device and hands it to a fresh second device', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    expect(dayIds(cloud(), 'mon')).toEqual(['a1'])
    expect(status(A).status).toBe('synced')
    expect(status(A).pending).toBe(false)

    const B = await boot('B')
    await signIn(B)
    expect(dayIds(local(B), 'mon')).toEqual(['a1'])
    expect(status(B).status).toBe('synced')
  })

  it('carries an edit to the other device live, and the echo does not push again', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    const B = await boot('B')
    await signIn(B)
    const writes = H.backend.writes

    await edit(B, withBlock('tue', todo('b1', 'From B')))
    expect(dayIds(cloud(), 'tue')).toEqual(['b1'])
    expect(dayIds(local(A), 'tue')).toEqual(['b1'])
    expect(H.backend.writes).toBe(writes + 1)
    expect(status(A).pending).toBe(false)
    expect(status(B).pending).toBe(false)
  })

  it('merges instead of overwriting when a window that missed updates makes an edit', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    const B = await boot('B')
    await signIn(B)

    // A stops hearing anything (asleep laptop, dead channel). B keeps working.
    H.backend.realtimeDown = true
    await edit(B, withBlock('tue', todo('b1', 'From B')))
    expect(dayIds(cloud(), 'tue')).toEqual(['b1'])
    expect(dayIds(local(A), 'tue')).toEqual([])

    // Stale A makes its own edit: it must not wipe b1 from the cloud.
    await edit(A, withBlock('wed', todo('a2', 'Later from A')))
    expect(dayIds(cloud(), 'tue')).toEqual(['b1'])
    expect(dayIds(cloud(), 'wed')).toEqual(['a2'])
    expect(dayIds(local(A), 'tue')).toEqual(['b1'])
    expect(status(A).pending).toBe(false)

    // B's periodic check brings a2 over even with Realtime still dead.
    await settle(31_000)
    expect(dayIds(local(B), 'wed')).toEqual(['a2'])
    expect(status(B).pending).toBe(false)
  })

  it('fetches the document when a Realtime event arrives without it (rows over 1 MiB)', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    const B = await boot('B')
    await signIn(B)
    H.backend.big = true

    await edit(A, withBlock('thu', todo('a2', 'Big doc edit')))
    expect(dayIds(local(B), 'thu')).toEqual(['a2'])
    expect(status(B).pending).toBe(false)
  })

  it('keeps offline edits and sends them, merged, once the connection is back', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    const B = await boot('B')
    await signIn(B)

    H.backend.offline = true
    fakeNavigator.onLine = false
    await edit(A, withBlock('fri', todo('a2', 'Written offline')))
    expect(status(A).status).toBe('error')
    expect(status(A).error).toMatch(/Offline/)
    expect(status(A).pending).toBe(true)
    expect(dayIds(cloud(), 'fri')).toEqual([])

    // Meanwhile B (on a network that works) adds something too.
    H.backend.offline = false
    await edit(B, withBlock('fri', todo('b1', 'From B while A was offline')))
    // A only sees the network return when the browser says so.
    fakeNavigator.onLine = true
    H.setCurrent('A')
    fire(winListeners, 'online')
    await settle()
    expect(dayIds(cloud(), 'fri').sort()).toEqual(['a2', 'b1'])
    expect(dayIds(local(A), 'fri').sort()).toEqual(['a2', 'b1'])
    expect(status(A).status).toBe('synced')
    expect(status(A).pending).toBe(false)
  })

  it('never lets an emptied planner replace a cloud copy with work in it', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    await edit(A, (doc) => ({ ...doc, week: { ...doc.week, days: { ...doc.week.days, mon: [] } }, lists: [] }))
    expect(status(A).status).toBe('error')
    expect(status(A).error).toMatch(/empty/)
    expect(dayIds(cloud(), 'mon')).toEqual(['a1'])
  })

  it('unions a device that synced before merging existed rather than picking a side', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    await edit(A, withBlock('tue', todo('a2', 'Also from A')))

    // C synced with this account under the old code (marker set, no base) and drifted: it has c1 and lacks a2.
    const C = await boot('C', withBlock('mon', todo('a1', 'From A')))
    H.localStorage.setItem(`badumching:synced:${UID}`, '1')
    C.store.useStore.setState({ data: { ...withBlock('wed', todo('c1', 'From C'))(local(C)), updatedAt: Date.now() - 100_000 } })
    await signIn(C)
    expect(dayIds(local(C), 'tue')).toEqual(['a2'])
    expect(dayIds(local(C), 'wed')).toEqual(['c1'])
    expect(dayIds(cloud(), 'wed')).toEqual(['c1'])
    expect(dayIds(cloud(), 'tue')).toEqual(['a2'])
    expect(status(C).pending).toBe(false)
  })

  it('pushes a waiting edit when the window is hidden, and looks for news when it is shown again', async () => {
    const A = await boot('A', withBlock('mon', todo('a1', 'From A')))
    await signIn(A)
    const B = await boot('B')
    await signIn(B)
    H.backend.realtimeDown = true

    // An edit still inside the 800 ms window when A is hidden goes up at once.
    H.setCurrent('A')
    const s = A.store.useStore.getState()
    s.replaceData({ ...withBlock('mon', todo('a2', 'Quick'))(s.data), updatedAt: Date.now() })
    fakeDocument.hidden = true
    fire(docListeners, 'visibilitychange')
    await settle(100)
    expect(dayIds(cloud(), 'mon')).toEqual(['a1', 'a2'])

    // B comes back into view and picks it up without waiting for the timer.
    H.setCurrent('B')
    fakeDocument.hidden = false
    fire(docListeners, 'visibilitychange')
    await settle(100)
    expect(dayIds(local(B), 'mon')).toEqual(['a1', 'a2'])
  })
})
