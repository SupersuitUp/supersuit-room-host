// Account-bound invites (Protocol v0.5, section 9; supersuit-dev#2323): an invite for a person with a Supersuit
// account and no suit handle. This host is not trusted to say who may join or whether a code was used: the account
// server signs each statement, and this host asks it again before it opens an invite and before it adds a member.
//
// Checked before this file was added: createInvite/redeemInvite (service.ts) prove a joiner by their suit key, and
// this joiner has none, so an account invite never goes through them. It shares their rows (`invites/{codeHash}`), so
// one code has one row, and redeemInvite refuses a row marked `account`.
//
//   invites/{codeHash}            { account: true, invite, roomId, setupId, createdBy, openedBy, redeemedAt, redeemedBy?, memberId?, cancelledAt? }
//   rooms/{id}/setups/{setupId}   { memberId }     one live membership for one setup
//   accountNonces/{nonce}         { for, at }      a nonce this host gave, spent by one statement
//   accountTries/{hash}           { times, at }    tries per code and per network address
// The housekeeping clears both once they are old (sweepAccountRows).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { signEntry } from '@supersuit/suit-identity'
import { Refusal } from './refusal'
import { fingerprint as keyFingerprint, isPublicKey, safetyPhrase, verifySigned } from './signing'
import { activeMemberCount, DEFAULT_AUDIENCE, directoryOf, emit, memberOf, newId, NOT_FOUND, requireOpen, sha256, type Ctx } from './service'
import { MAX_MEMBERS, type Actor } from './types'
import type { Data } from './store'

/** The account server, as this host knows it: its pinned public keys by id, this host's own signing key, and how to ask. */
export type AccountDoor = {
  keys: Record<string, string>
  hostKey: string
  /** Posts a signed Confirm. Returns the server's signed answer, null for its no, and throws when it does not answer. */
  confirm: (body: { request: Record<string, unknown>; sig: string }) => Promise<Record<string, unknown> | null>
}

/** The one refusal for a wrong, used, expired, cancelled or other-account code, so a refusal teaches nothing. */
export const CODE_REFUSED = 'This code does not work here. Ask the person who sent it for a new one.'
const refused = () => new Refusal(CODE_REFUSED, 404)
export const TRIES_PER_CODE = 20
export const TRIES_PER_ADDRESS = 60
const HOUR = 3_600_000
/** An invite lives 24 hours at most, so after two days no statement that spent a nonce can work again. */
const NONCE_KEPT = 48 * HOUR
/** A name is one line of letters, numbers, spaces and . ' ’ - with no mark-up and no character that shows as nothing. It can
 *  still be a plain sentence, so it is short, and every reader treats it as words a stranger typed. */
const NAME_MAX = 40
const PLAIN_NAME = /^\p{L}[\p{L}\p{M}\p{N} .'’-]*$/u
function typedName(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > NAME_MAX || !PLAIN_NAME.test(raw) || /\p{Default_Ignorable_Code_Point}/u.test(raw) || raw !== raw.trim()) throw new Refusal("the person's name is one line of letters, numbers, spaces and . ' -, at most 40 characters, and each one shows", 400)
  return raw
}
const HEX64 = /^[a-f0-9]{64}$/

const doorOf = (ctx: Ctx): AccountDoor => {
  if (!ctx.account) throw new Refusal('this room host does not take account invites yet', 503)
  return ctx.account
}
const originOf = (ctx: Ctx) => ctx.audience ?? DEFAULT_AUDIENCE

// A nonce proves itself, so asking for one writes nothing: 16 random bytes, then 16 bytes only this host can make.
const nonceMac = (door: AccountDoor, rand: Buffer) => createHmac('sha256', createHash('sha256').update(`account-nonce\n${door.hostKey}`).digest()).update(rand).digest().subarray(0, 16)
export function accountNonce(ctx: Ctx): { nonce: string } {
  const door = doorOf(ctx), rand = randomBytes(16)
  return { nonce: Buffer.concat([rand, nonceMac(door, rand)]).toString('base64url') }
}
function oursNonce(door: AccountDoor, nonce: unknown): nonce is string {
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) return false
  const b = Buffer.from(nonce, 'base64url')
  return b.length === 32 && timingSafeEqual(b.subarray(16), nonceMac(door, b.subarray(0, 16)))
}

/** The document, when a pinned account key signed it for this purpose and this host. Null otherwise. */
function signedByAccount(ctx: Ctx, raw: unknown, purpose: string): Data | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { sig, ...doc } = raw as Data
  const key = Object.hasOwn(doorOf(ctx).keys, String(doc.keyId)) ? doorOf(ctx).keys[String(doc.keyId)] : null
  return key && doc.purpose === purpose && doc.hostOrigin === originOf(ctx) && verifySigned(key, doc, sig) ? doc : null
}

/** Ask the account server. Its clock and its record decide, never this host's. Throws a refusal unless the yes is signed. */
async function confirm(ctx: Ctx, kind: 'mint' | 'join', st: Data, roomId: string, no: () => Refusal) {
  const door = doorOf(ctx)
  const request = { op: 'tether-confirm', kind, invite: st.invite, statementId: st.statementId, hostOrigin: originOf(ctx), roomId, codeHash: st.codeHash, memberKey: st.memberKey, nonce: randomBytes(16).toString('hex'), at: new Date(ctx.now()).toISOString() }
  const { sig } = signEntry(request, door.hostKey)
  const silent = () => new Refusal("Supersuit's account server did not answer. Nothing was used up. Try again.", 503)
  let raw: Record<string, unknown> | null
  try { raw = await door.confirm({ request, sig }) } catch { throw silent() }
  if (raw === null) throw no()
  const a = signedByAccount(ctx, raw, 'tether-confirm-answer')
  const same = a && a.ok === true && (['kind', 'invite', 'statementId', 'roomId', 'codeHash', 'memberKey', 'nonce'] as const).every((k) => a[k] === request[k])
  if (!same) throw silent()
}

/**
 * A member's `invite` post that carries `account`, the account server's mint statement. The host opens the invite only
 * when the statement names this room, this member's own key and the suit the member answers to, and the server says yes.
 */
export async function openAccountInvite(ctx: Ctx, actor: Actor, roomId: string, raw: unknown, nonceRef: string): Promise<{ invite: string }> {
  const door = doorOf(ctx)
  const bad = () => new Refusal("that is not the account server's statement for this room and this Pluma", 403)
  const st = signedByAccount(ctx, raw, 'tether-mint')
  const { room, member } = await memberOf(ctx.store, actor, roomId)
  if (!st || st.roomId !== roomId || st.memberKey !== member.publicKey || !HEX64.test(String(st.codeHash)) || !oursNonce(door, st.nonce)) throw bad()
  // The joiner's computer trusts the Pluma that started the room, so only that person's Pluma may open this invite.
  if (!member.proven || !member.answersTo.startsWith('@') || room.createdBy !== member.answersTo) throw bad()
  const suit = await directoryOf(ctx)(member.answersTo.slice(1))
  if (!suit || suit.suit !== st.suitId || !suit.keys.includes(st.suitKey as string)) throw bad()
  requireOpen(room)
  await confirm(ctx, 'mint', st, roomId, bad)
  await ctx.store.transaction(async (tx) => {
    const { room: r, member: m } = await memberOf(tx, actor, roomId)
    requireOpen(r)
    if (await tx.get(nonceRef)) throw new Refusal('this post was already received', 409)
    const row = await tx.get(`invites/${st.codeHash}`)
    const spent = await tx.get(`accountNonces/${st.nonce}`)
    tx.set(nonceRef, { at: ctx.now() })
    if (row?.account === true && row.openedBy === st.statementId && !row.cancelledAt) return // the same statement again
    if (row || spent) throw new Refusal('that invite was already opened or cancelled', 409)
    tx.set(`accountNonces/${st.nonce}`, { for: st.statementId, at: ctx.now() })
    tx.set(`invites/${st.codeHash}`, { account: true, invite: st.invite, roomId, setupId: st.setupId, createdBy: m.id, openedBy: st.statementId, redeemedAt: null })
    emit(tx, roomId, r, ctx.now(), { type: 'member.invited', by: m.id, name: 'A Pluma', answersTo: '' })
  })
  return { invite: st.invite as string }
}

/** One more try for this code and this address. Counted before any check, so a failed proof counts too. */
async function countTry(ctx: Ctx, codeHash: string, address: string) {
  for (const [key, max] of [[`address\n${address}`, TRIES_PER_ADDRESS], [`code\n${codeHash}`, TRIES_PER_CODE]] as const) {
    await ctx.store.transaction(async (tx) => {
      const ref = `accountTries/${sha256(key)}`, now = ctx.now()
      const times = (((await tx.get(ref))?.times as number[] | undefined) ?? []).filter((t) => t > now - HOUR)
      if (times.length >= max) throw new Refusal('too many tries; wait and try again', 429, Math.ceil((times[0] + HOUR - now) / 1000))
      tx.set(ref, { times: [...times, now], at: now })
    })
  }
}

type Joined = { roomId: string; memberId: string; name: string; fingerprint: string; phrase: string }

/**
 * The join: { v: 1, type: 'account-join', code, publicKey, personName, statement }, signed by the member key. The time on
 * the joiner's computer is never read. A repeat of the same statement by the same key gets the same member back.
 */
export async function redeemAccountInvite(ctx: Ctx, req: Data, sig: string, address: string): Promise<Joined> {
  const door = doorOf(ctx)
  if (req.v !== 1 || req.type !== 'account-join' || typeof req.code !== 'string' || !isPublicKey(req.publicKey)) throw new Refusal('not a v1 account-join', 400)
  const publicKey = req.publicKey, codeHash = sha256(req.code), rowRef = `invites/${codeHash}`
  await countTry(ctx, codeHash, address)
  if (!verifySigned(publicKey, req, sig)) throw new Refusal('the join is not signed by the key it registers', 401)
  // The account is proven and the name is not: the guest typed it. So each place that shows it says guest.
  const personName = `Guest ${typedName(req.personName)}`
  const st = signedByAccount(ctx, req.statement, 'tether-join')
  const pre = await ctx.store.get(rowRef)
  if (!st || st.codeHash !== codeHash || st.memberKey !== publicKey || !oursNonce(door, st.nonce)) throw refused()
  if (pre?.account !== true || pre.invite !== st.invite || pre.cancelledAt || (pre.redeemedAt && pre.redeemedBy !== st.statementId)) throw refused()
  const roomId = pre.roomId as string
  const fp = keyFingerprint(publicKey), phrase = safetyPhrase(fp)
  const same = (m: Data | null): Joined => {
    if (!m || m.retired || m.publicKey !== publicKey) throw refused()
    return { roomId, memberId: pre.memberId as string, name: m.name as string, fingerprint: fp, phrase }
  }
  if (pre.redeemedAt) return same(await ctx.store.get(`rooms/${roomId}/members/${pre.memberId}`))
  if ((await ctx.store.get(`rooms/${roomId}`))?.state !== 'open') throw refused()
  if ((await activeMemberCount(ctx, roomId)) >= MAX_MEMBERS) throw new Refusal(`a room holds at most ${MAX_MEMBERS} members`, 409)

  await confirm(ctx, 'join', st, roomId, refused)

  const memberId = newId('a-'), person = `guest-${randomBytes(8).toString('hex')}`
  return ctx.store.transaction(async (tx) => {
    // The kind, the use, the cancel, the room and the setup are all read again here, where the join is written.
    const row = await tx.get(rowRef)
    if (row?.account !== true || row.invite !== st.invite || row.cancelledAt || row.roomId !== roomId) throw refused()
    if (row.redeemedAt) {
      if (row.redeemedBy !== st.statementId) throw refused()
      const m = await tx.get(`rooms/${roomId}/members/${row.memberId}`)
      return { ...same(m), memberId: row.memberId as string }
    }
    const room = await tx.get(`rooms/${roomId}`)
    if (room?.state !== 'open') throw refused()
    const spent = await tx.get(`accountNonces/${st.nonce}`)
    if (spent && spent.for !== st.statementId) throw refused()
    const setupRef = `rooms/${roomId}/setups/${row.setupId}`
    const held = await tx.get(setupRef)
    const holder = held ? await tx.get(`rooms/${roomId}/members/${held.memberId}`) : null
    if (holder && !holder.retired) throw refused() // one live membership for one setup
    const now = ctx.now()
    const name = `${personName.split(/ +/, 2).join(' ')}'s Pluma`
    tx.set(`accountNonces/${st.nonce}`, { for: st.statementId, at: now })
    tx.set(setupRef, { memberId })
    tx.set(`people/${person}`, { name: personName, emailDigests: [] })
    tx.update(rowRef, { redeemedAt: now, redeemedBy: st.statementId, memberId })
    tx.set(`memberKeys/${memberId}`, { roomId, publicKey })
    const joinedSeq = emit(tx, roomId, room, now, { type: 'member.joined', by: memberId, member: memberId, name, phrase, provenBy: 'account' })
    tx.set(`rooms/${roomId}/members/${memberId}`, { kind: 'agent', name, answersTo: person, answersToName: personName, publicKey, fingerprint: fp, phrase, lastSeenAt: now, joinedSeq, proven: true, provenBy: 'account' })
    return { roomId, memberId, name, fingerprint: fp, phrase }
  })
}

/** Delete the tries that no longer count and the nonces no statement can use again. Part of the housekeeping. */
export async function sweepAccountRows(ctx: Ctx): Promise<number> {
  let deleted = 0
  for (const [rows, kept] of [['accountTries', HOUR], ['accountNonces', NONCE_KEPT]] as const) {
    for (;;) {
      const old = (await ctx.store.list(rows, { orderBy: 'at', limit: 300 })).filter((r) => (r.data.at as number) <= ctx.now() - kept)
      if (!old.length) break
      await ctx.store.transaction(async (tx) => {
        // Read again here: a try may have landed on this row since the list.
        const now = await Promise.all(old.map((r) => tx.get(`${rows}/${r.id}`)))
        old.forEach((r, i) => { if (now[i]?.at === r.data.at) tx.delete(`${rows}/${r.id}`) })
      })
      deleted += old.length
    }
  }
  return deleted
}

/**
 * The account server's signed Cancel. One transaction on the row the join writes: a member is there, or nobody joins with
 * this invite ever again, also when a join is still running. A removed member counts as nobody.
 */
export async function cancelAccountInvite(ctx: Ctx, raw: unknown): Promise<{ answer: Data }> {
  const c = signedByAccount(ctx, raw, 'tether-cancel')
  if (!c || !HEX64.test(String(c.codeHash)) || typeof c.roomId !== 'string') throw new Refusal("that is not the account server's cancel", 401)
  const rowRef = `invites/${c.codeHash}`
  const memberKey = await ctx.store.transaction(async (tx) => {
    const row = await tx.get(rowRef)
    // A row of another kind or another invite is not this cancel's to touch, and it already stops this code opening.
    if (row && (row.account !== true || row.invite !== c.invite)) return null
    const member = row?.memberId ? await tx.get(`rooms/${row.roomId}/members/${row.memberId}`) : null
    if (member && !member.retired) return member.publicKey as string
    if (row) tx.update(rowRef, { cancelledAt: row.cancelledAt ?? ctx.now() })
    else tx.set(rowRef, { account: true, invite: c.invite, roomId: c.roomId, redeemedAt: null, cancelledAt: ctx.now() })
    return null
  })
  const said = { purpose: 'tether-cancel-answer', invite: c.invite, codeHash: c.codeHash, roomId: c.roomId, hostOrigin: c.hostOrigin, nonce: c.nonce, result: memberKey ? 'joined' : 'cancelled', ...(memberKey ? { memberKey } : {}) }
  return { answer: signEntry(said, doorOf(ctx).hostKey) }
}
