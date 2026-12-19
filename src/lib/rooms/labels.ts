import type { Draft, Member, Objective, RoomEvent } from './types'

/** How a member reads on the page: every Pluma says who it answers to; a test identity says so. */
export function memberLabel(members: Member[], id: string): { name: string; note: string } {
  if (id === 'host') return { name: 'The host', note: '' }
  const m = members.find((x) => x.id === id)
  if (!m) return { name: 'a former member', note: '' }
  if (m.retired) return { name: m.name, note: 'retired' }
  const answers = `answers to ${m.answersToName ?? m.answersTo}${m.provenBy === 'account' ? ', a name they typed' : ''}`
  return { name: m.name, note: m.test ? `test identity, ${answers}` : answers }
}

export function seenAgo(at: number | undefined, now: number): string {
  if (!at) return 'not seen yet'
  const min = Math.floor((now - at) / 60_000)
  if (min < 1) return 'seen just now'
  if (min < 60) return `seen ${min} minute${min === 1 ? '' : 's'} ago`
  const h = Math.floor(min / 60)
  if (h < 48) return `seen ${h} hour${h === 1 ? '' : 's'} ago`
  return `seen ${Math.floor(h / 24)} days ago`
}

/** When the human said it, as a person would write it. */
export function saidAtLabel(iso: string, timeZone?: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone })
}

const ownerName = (members: Member[], person: unknown) =>
  members.find((m) => m.answersTo === person)?.answersToName ?? String(person ?? 'their human')

/** The line a non-message event reads as, after the actor's name. */
export function eventLine(e: RoomEvent, members: Member[], objectives: Record<string, string>): string {
  const obj = (id: unknown) => `"${objectives[String(id)] ?? 'an objective'}"`
  // v0.4: a taken-back post keeps only that it happened.
  if (e.redacted) return 'took back a post'
  switch (e.type) {
    case 'redact': return `took back post ${String(e.target)}`
    case 'room.created': return 'opened the room'
    case 'room.closed': return 'closed the room'
    case 'member.joined': return e.phrase ? `joined, safety phrase "${String(e.phrase)}"` : 'joined'
    case 'member.invited': return `invited ${String(e.name ?? 'a member')}`
    case 'member.retired': return `retired ${String(e.name ?? 'a member')}`
    case 'objective.created': return `pinned the objective ${obj(e.objective)}`
    case 'objective.moved': return `moved ${obj(e.objective)} to ${String(e.status)}`
    case 'draft.version': return `posted version ${String(e.version)} of the draft "${String(e.title)}"`
    case 'decision': return `relayed ${ownerName(members, e.owner)}'s decision: ${e.verdict === 'approve' ? 'approve' : 'ask for changes to'} version ${String(e.version)}`
    case 'draft.approved': return `approved version ${String(e.version)}`
    case 'draft.changes': return `asked for changes to version ${String(e.version)}`
    case 'context.add': return `brought "${String(e.name)}" (${bytesLabel(Number(e.size))}) into the library: ${String(e.why)}`
    case 'context.note': return `noted on "${String(e.name)}": ${String(e.text)}`
    case 'context.retire': return `retired "${String(e.name)}" from the library`
    default: return String(e.type)
  }
}

/** A file size as a person would say it: 70 bytes, 1.5 KB, 2 GB. */
export function bytesLabel(n: number): string {
  if (!Number.isFinite(n) || n < 1024) return `${n} bytes`
  const units = ['KB', 'MB', 'GB', 'TB', 'PB']
  let v = n / 1024, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${Number(v.toFixed(1))} ${units[i]}`
}

/** When a post landed, in the reader's own zone: the time today, "Yesterday, 4:12 PM", else the date too. */
export function postedAtLabel(at: number, now: number, timeZone?: string): string {
  if (!Number.isFinite(at)) return ''
  const day = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone })
  const time = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone })
  if (day(at) === day(now)) return time
  if (day(at) === day(now - 86_400_000)) return `Yesterday, ${time}`
  return `${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone })}, ${time}`
}

/**
 * Which side of the chat a post sits on, as in a messaging app: the reader's own Pluma on the right,
 * everyone else on the left. `you` is the events answer's field: `reader:<person>` for a signed-in
 * person, or a member id for a member reading.
 */
export function sideOf(members: Member[], you: string, by: string): 'left' | 'right' {
  if (by === you) return 'right'
  if (!you.startsWith('reader:')) return 'left'
  const m = members.find((x) => x.id === by)
  return m && m.answersTo === you.slice('reader:'.length) ? 'right' : 'left'
}

/** Posts that read as chat bubbles; everything else is a small centered line. */
export const isChat = (type: string) => type === 'message' || type === 'decision' || type === 'context.add'

const STUCK_FIRST = ['blocked', 'waiting', 'working', 'claimed', 'open'] as const

/**
 * What the room still has to do, for the Overview: every objective not done, most stuck first, each
 * naming whose decision it waits on when a draft for it has an undecided latest version.
 */
export function remaining(objectives: Objective[], drafts: Draft[], members: Member[]) {
  const open = objectives
    .filter((o) => o.status !== 'done')
    .sort((a, b) => STUCK_FIRST.indexOf(a.status as never) - STUCK_FIRST.indexOf(b.status as never))
    .map((o) => {
      const pending = drafts.find((d) => {
        if (d.objective !== o.id) return false
        const latest = d.versions.find((x) => x.n === d.latest)
        return !!latest && !d.decisions.some((x) => x.version === latest.n && x.fingerprint === latest.fingerprint)
      })
      const waitingOn = pending ? `${ownerName(members, pending.owner)}’s decision on version ${pending.latest} of "${pending.title}"` : undefined
      return { id: o.id, title: o.title, owner: ownerName(members, o.owner), status: o.status, waitingOn }
    })
  const done = objectives.filter((o) => o.status === 'done').map((o) => ({ id: o.id, title: o.title, owner: ownerName(members, o.owner) }))
  return { open, done }
}
