// src/lib/tether-log/model.test.ts
import { describe, it, expect } from 'vitest'
import { tetherLog } from './model.ts'
import { storyFixture as S, sittingsFixture } from './story-fixture.ts'

const m = tetherLog(S)

describe('tetherLog, on the shape of a real tether', () => {
  it('runs newest first, and numbers entries from the first, with bookkeeping left out', () => {
    expect(m.entries.map((e) => e.seq)).toEqual([12, 10, 9, 8, 7, 6, 5])
    expect(m.entries.map((e) => e.no)).toEqual([7, 6, 5, 4, 3, 2, 1])
  })
  it('gives each Pluma its side, by join order', () => {
    expect(m.entries.find((e) => e.seq === 5)).toMatchObject({ side: 'right', who: "Ben's Pluma" })
    expect(m.entries.find((e) => e.seq === 6)).toMatchObject({ side: 'left' })
    expect([m.left.count, m.right?.count]).toEqual([5, 2])
  })
  it('turns a reversal into links both ways, by entry number', () => {
    expect(m.entries.find((e) => e.seq === 5)).toMatchObject({ reversedBy: 4 })
    expect(m.entries.find((e) => e.seq === 8)).toMatchObject({ reverses: [1] })
  })
  it('shows a person\'s words with who carried them', () => {
    expect(m.entries.find((e) => e.seq === 7)).toMatchObject({ kind: 'said', words: 'why not just share the whole bed', saidBy: 'Ben', carriedBy: "Ben's Pluma" })
    expect(m.entries.find((e) => e.seq === 10)).toMatchObject({ kind: 'decision', words: 'Tomatoes and basil', saidBy: 'Ada', rejected: 'Squash and beans', reason: 'They fit the bed.' })
  })
  it('says whose move it is from `next`, never from a guess', () => {
    expect(m.standing).toMatchObject({ state: 'Waiting', waitingOn: "Ben's Pluma", line: "Waiting on Ben's Pluma" })
    const noNext = { ...S, events: S.events.filter((e) => e.seq !== 12) }
    expect(tetherLog(noNext).standing).toMatchObject({ state: 'Working', waitingOn: null })
  })
  it('counts a handoff when `next` changes', () => {
    expect(m.handoffs).toBe(1)
    const two = { ...S, events: [...S.events, { seq: 13, type: 'step', by: 'a-ben', at: S.events[11].at + 1, text: 'Read it.', next: 'a-ada' }] }
    expect(tetherLog(two).handoffs).toBe(2)
  })
  it('fills Settled and Still open', () => {
    expect(m.settled[0]).toMatchObject({ text: 'Tomatoes and basil', person: true })
    expect(m.settled.map((s) => s.text)).toContain('Booked the plot with the garden office.')
    expect(m.open.map((o) => o.text)).toContain("Waiting on Ben's Pluma")
    expect(m.open.map((o) => o.text)).toContain(S.objectives[0].done)
  })
  it('writes the story from typed events, one line for each decision and each proof', () => {
    expect(m.story).toEqual(['Ada decided: "Tomatoes and basil".', "Ada's Pluma: Booked the plot with the garden office. Proof: booking receipt."])
  })
  it('keeps chat out of the entries and in the conversation', () => {
    expect(m.entries.some((e) => e.seq === 11)).toBe(false)
    expect(m.conversation.map((c) => c.seq)).toContain(11)
  })
  it('counts the signature checks, and a failure stays a failure', () => {
    expect(m.signatures).toMatchObject({ total: 11, signed: 11, failed: 0 })
    expect(tetherLog({ ...S, checks: { ...S.checks, 6: 'failed' } }).signatures.failed).toBe(1)
  })
  it('counts only posts: a line the host wrote for a member, with no signature to check, is not a post', () => {
    const withJoin = tetherLog({ ...S, checks: { ...S.checks, 2: 'unsigned', 3: 'unsigned' } })
    expect(withJoin.signatures).toMatchObject({ total: 9, signed: 9, failed: 0 })
  })
  it('keeps one line for a redaction and nothing of what it removed', () => {
    const gone = { ...S, events: S.events.map((e) => (e.seq === 6 ? { seq: 6, type: 'step', by: 'a-ada', at: e.at, redacted: { by: 'a-ada', at: e.at + 1 } } : e)), checks: { ...S.checks, 6: 'redacted' as const } }
    const e = tetherLog(gone).entries.find((x) => x.seq === 6)!
    expect(e).toMatchObject({ kind: 'redacted', who: "Ada's Pluma" })
    expect(e.text).toBeUndefined()
  })
  it('reads Done when the room closes or the objectives finish', () => {
    expect(tetherLog({ ...S, room: { ...S.room, state: 'closed', closedAt: 9 } }).standing.state).toBe('Done')
    expect(tetherLog({ ...S, objectives: [{ ...S.objectives[0], status: 'done' }] }).standing.state).toBe('Done')
  })
  it('handles a log with one member and no entries', () => {
    const lone = tetherLog({ ...S, members: [S.members[0]], events: S.events.slice(0, 2), drafts: [] })
    expect(lone.entries).toEqual([])
    expect(lone.right).toBeNull()
  })
})

describe('the fixture is invented', () => {
  it('holds no commit id and no words from a real tether', () => {
    const all = JSON.stringify(S)
    // A commit id: 7 to 40 hex characters with at least one letter and one digit (a timestamp has no letter).
    expect(all).not.toMatch(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/)
    for (const w of ['Invite tree', 'commit', 'card', 'server', 'handle', 'Supersuit']) expect(`${w}: ${all.includes(w)}`).toBe(`${w}: false`)
  })
})

describe('sittings', () => {
  it('spans each tethered supersession from joined to left, and an open one runs to now', () => {
    const s = tetherLog(sittingsFixture).sittings
    expect(s).toEqual([
      { memberId: 'a-ada', who: "Ada's Pluma", name: 'Planning the plot', from: Date.parse('2026-11-05T16:21:00.000Z'), fromSeq: 13, to: Date.parse('2026-11-05T16:30:00.000Z'), toSeq: 15 },
      { memberId: 'a-ben', who: "Ben's Pluma", name: 'Watering days', from: Date.parse('2026-11-05T16:22:00.000Z'), fromSeq: 14, to: null, toSeq: null },
    ])
    expect(tetherLog(S).sittings).toEqual([])
  })
  it('a second join by the same Pluma closes its open span first', () => {
    const again = { ...sittingsFixture, events: [...sittingsFixture.events, { seq: 16, type: 'session', by: 'a-ben', at: Date.parse('2026-11-05T17:00:00.000Z'), state: 'joined', name: 'Later' }] }
    expect(tetherLog(again).sittings.filter((x) => x.memberId === 'a-ben').map((x) => [x.name, x.toSeq])).toEqual([['Watering days', 16], ['Later', null]])
  })
})

describe('tetherLog, in a room of three or more (supersuit-dev#2756)', () => {
  const cara = { id: 'a-cara', name: "Cara's Pluma", answersTo: 'cara', answersToName: 'Cara' }
  it('names who leads, from the chief the host gives', () => {
    const three = tetherLog({ ...S, room: { ...S.room, chief: 'a-cara' }, members: [...S.members, cara] })
    expect(three.chief).toEqual({ name: "Cara's Pluma", answersTo: 'Cara' })
    expect(three.people).toEqual(['Ada', 'Ben', 'Cara'])
  })
  it('names no lead between two', () => {
    expect(tetherLog({ ...S, room: { ...S.room, chief: S.members[0].id } }).chief).toBeNull()
  })
})

describe('a room of three Plumas (the third member was drawn in the first member\'s column)', () => {
  const cara = { id: 'a-cara', name: "Cara's Pluma", answersTo: 'cara', answersToName: 'Cara', lastSeenAt: S.events[0].at + 1 }
  const three = tetherLog({ ...S, members: [...S.members, cara], events: [...S.events, { seq: 99, type: 'step', by: 'a-cara', at: S.events[0].at + 99 * 60000, text: 'Tested the watering timer on a real tap.' }] })
  it('never puts a third Pluma on the first Pluma\'s side, and names who wrote each entry', () => {
    expect(three.entries.find((e) => e.seq === 99)).toMatchObject({ side: 'right', who: "Cara's Pluma", memberId: 'a-cara' })
    expect(three.entries.filter((e) => e.side === 'left').every((e) => e.memberId === 'a-ada')).toBe(true)
  })
  it('counts every Pluma\'s own entries, not each side\'s', () => {
    expect(three.members.map((x) => [x.name, x.count])).toEqual([["Ada's Pluma", 5], ["Ben's Pluma", 2], ["Cara's Pluma", 1]])
  })
})
