// src/lib/rooms/idle-read.test.ts
// Every member's computer reads its rooms on a timer, and most of those reads find nothing new. These tests
// hold both halves of that: an idle read asks the store for almost nothing, and no change is ever missed.
import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryStore } from './memory-store'
import * as rooms from './service'
import type { ListOptions } from './store'
import { join, post, type P } from './test-members'

class CountingStore extends MemoryStore {
  lists: string[] = []
  override async list(collection: string, opts: ListOptions = {}) {
    this.lists.push(collection)
    return super.list(collection, opts)
  }
}

let store: CountingStore, ctx: rooms.Ctx, now: number, roomId: string, ada: P, bo: P
const as = (p: P) => ({ kind: 'agent' as const, roomId, memberId: p.memberId })
const readAt = (p: P, after: number) => rooms.read(ctx, as(p), roomId, after)
/** The same read on a host that has never seen the room: what a read said before anything was kept. */
const fresh = async (p: P, after: number) => {
  const cold = new MemoryStore()
  for (const [k, v] of store.docs) cold.docs.set(k, structuredClone(v))
  return rooms.read({ ...ctx, store: cold }, as(p), roomId, after)
}

beforeEach(async () => {
  now = Date.parse('2026-12-25T12:00:00.000Z')
  store = new CountingStore()
  ctx = { store, now: () => now }
  await rooms.addPerson(ctx, { key: 'ada', name: 'Ada', emails: [] })
  await rooms.addPerson(ctx, { key: 'bo', name: 'Bo', emails: [] })
  roomId = await rooms.createRoom(ctx, { person: 'ada', name: 'R' })
  ada = await join(ctx, roomId, "Ada's Pluma", 'ada')
  bo = await join(ctx, roomId, "Bo's Pluma", 'bo')
  await post(ctx, ada, 'objective', { title: 'Ship it.', done: 'It ships.', owner: 'ada' })
  await post(ctx, ada, 'draft', { title: 'Note', text: 'One.' })
  await post(ctx, ada, 'draft', { title: 'Letter', text: 'Two.' })
})

describe('an idle read', () => {
  it('lists only the members when the room has not moved since the last read', async () => {
    const { cursor } = await readAt(ada, 0)
    store.lists = []
    await readAt(ada, cursor)
    expect(store.lists).toEqual([`rooms/${roomId}/members`])
  })

  it('is shared by every member of the room', async () => {
    const { cursor } = await readAt(ada, 0)
    store.lists = []
    await readAt(bo, cursor)
    expect(store.lists).toEqual([`rooms/${roomId}/members`])
  })

  it('answers with exactly what a full read answers', async () => {
    const { cursor } = await readAt(ada, 0)
    const idle = await readAt(ada, cursor)
    expect(idle.drafts).toHaveLength(2)
    expect(idle).toEqual(await fresh(ada, cursor))
  })

  it('still shows when each member was last here', async () => {
    const { cursor } = await readAt(ada, 0)
    now += 60_000
    await readAt(bo, cursor)
    const seen = (await readAt(ada, cursor)).members.find((m) => m.id === bo.memberId)!
    expect(seen.lastSeenAt).toBe(now)
  })

  it('gives the whole log to a reader who starts from the beginning', async () => {
    await readAt(ada, 0)
    const { events } = await readAt(bo, 0)
    expect(events.length).toBeGreaterThan(0)
    expect(events.at(-1)!.seq).toBe(events.length)
  })
})

describe('a change is never missed', () => {
  // Each kind of post that changes what a read carries besides events, straight after a read that was kept.
  const changes: [string, () => Promise<unknown>][] = [
    ['a new objective', () => post(ctx, bo, 'objective', { title: 'Second.', done: 'Done.', owner: 'bo' })],
    ['a moved objective', async () => post(ctx, bo, 'objective.move', { objective: (await fresh(bo, 0)).objectives[0].id, status: 'claimed' })],
    ['an amended objective', async () => post(ctx, ada, 'objective.amend', { objective: (await fresh(ada, 0)).objectives[0].id, title: 'Ship it well.', reason: 'clearer' })],
    ['a new draft', () => post(ctx, bo, 'draft', { title: 'Third', text: 'Three.' })],
    ['a new version', async () => post(ctx, ada, 'draft.version', { draft: (await fresh(ada, 0)).drafts[0].id, text: 'One, better.' })],
    ['a decision', async () => { const d = (await fresh(ada, 0)).drafts[0]; return post(ctx, ada, 'decision', { draft: d.id, version: 1, fingerprint: d.versions[0].fingerprint, verdict: 'approve', words: 'Yes.', saidAt: new Date(now).toISOString() }) }],
    ['a draft taken back', async () => post(ctx, ada, 'redact', { target: (await fresh(ada, 0)).events.find((e) => e.type === 'draft.version')!.seq })],
    ['a page asked for', () => post(ctx, ada, 'share.request', { upTo: 2 })],
    ['a closed room', () => post(ctx, ada, 'room.close', {})],
    ['a retired member', () => rooms.retireMember(ctx, roomId, bo.memberId)],
  ]
  it.each(changes)('%s shows in the next read', async (_, change) => {
    const before = await readAt(ada, 0)
    await change()
    const after = await readAt(ada, before.cursor)
    expect(after.events.length).toBeGreaterThan(0)
    expect(after).toEqual(await fresh(ada, before.cursor))
  })

  // A post that commits after a read took the room's seq and before it listed the events.
  const landsMidRead = (change: () => Promise<unknown>) => {
    const real = store.get.bind(store)
    let left = 2 // the member check reads the room first; the read's own seq comes from the second
    store.get = async (path) => {
      const data = await real(path)
      if (path === `rooms/${roomId}` && --left === 0) { store.get = real; await change() }
      return data
    }
  }
  const newObjective = () => post(ctx, bo, 'objective', { title: 'Second.', done: 'Done.', owner: 'bo' })

  it('a post that lands during a read arrives whole in the next one, never as an event without its objective', async () => {
    const { cursor } = await readAt(ada, 0)
    await post(ctx, ada, 'step', { text: 'So that the read lists events.' })
    await readAt(bo, cursor)
    landsMidRead(newObjective)
    const during = await readAt(ada, cursor)
    expect(during.objectives).toHaveLength(1)
    expect(during.events.map((e) => e.type)).toEqual(['step'])
    const next = await readAt(ada, during.cursor)
    expect(next.objectives).toHaveLength(2)
    expect(next.events.map((e) => e.type)).toEqual(['objective.created'])
  })

  it('a post that lands while the log is read is left out of both the log and its objectives', async () => {
    await readAt(ada, 0)
    landsMidRead(newObjective)
    const log = await rooms.readLog(ctx, as(ada), roomId)
    expect(log.objectives).toHaveLength(1)
    expect(log.events.filter((e) => e.type === 'objective.created')).toHaveLength(1)
  })

  it('a file added to the library, and a note on it, show in the next read', async () => {
    const file = { sha256: 'a'.repeat(64), crc32c: 'AAAAAA==', size: 3, name: 'a.txt', contentType: 'text/plain' }
    ctx.objects = { stat: async () => ({ size: file.size, crc32c: file.crc32c }) } as unknown as rooms.Ctx['objects']
    const { cursor } = await readAt(ada, 0)
    await post(ctx, ada, 'context.add', { ...file, why: 'The source.' })
    expect((await readAt(ada, cursor)).context.map((c) => c.name)).toEqual(['a.txt'])
    await post(ctx, bo, 'context.note', { sha256: file.sha256, text: 'Page 2.' })
    expect((await readAt(ada, cursor)).context[0].notes).toHaveLength(1)
  })

  it('a host that serves many rooms lets go of the one read longest ago', async () => {
    const { cursor } = await readAt(ada, 0)
    for (let i = 0; i < rooms.MAX_ROOMS_KEPT; i++) {
      const id = await rooms.createRoom(ctx, { person: 'ada', name: `R${i}` })
      const p = await join(ctx, id, "Ada's Pluma", 'ada')
      await rooms.read(ctx, { kind: 'agent', roomId: id, memberId: p.memberId }, id, 0)
    }
    store.lists = []
    await readAt(ada, cursor)
    expect(store.lists).toContain(`rooms/${roomId}/drafts`)
  })

  it('a read that failed is not kept', async () => {
    const real = store.list.bind(store)
    let fail = true
    store.list = async (c, o) => { if (fail && c.endsWith('/drafts')) throw new Error('unavailable'); return real(c, o) }
    await expect(readAt(ada, 0)).rejects.toThrow('unavailable')
    fail = false
    expect((await readAt(ada, 0)).drafts).toHaveLength(2)
  })
})
