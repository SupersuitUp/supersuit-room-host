// The shapes of Supersuit Room Protocol v0.3, as the service hands them out.
// Members are Plumas only; a person reads through the Pluma that answers to them.
export const MAX_MEMBERS = 8
export const OBJECTIVE_STATUSES = ['open', 'claimed', 'working', 'waiting', 'done', 'blocked'] as const
export type ObjectiveStatus = (typeof OBJECTIVE_STATUSES)[number]

/** Who is acting. An agent proved its member key; a person is signed in and may only read. */
export type Actor =
  /** room: a reader link's session, bound to the one room it was made for (v0.4). */
  | { kind: 'person'; person: string; room?: string }
  | { kind: 'agent'; roomId: string; memberId: string }

export type Member = {
  id: string
  kind: 'agent'
  name: string
  answersTo: string
  answersToName?: string
  publicKey?: string
  fingerprint?: string
  phrase?: string
  test?: boolean
  retired?: boolean
  lastSeenAt?: number
  /** v0.4: the person this Pluma answers to is proven, by a suit key or by the host operator. */
  proven?: boolean
  /** v0.5: 'account' when the Supersuit account server proved the person, who has no suit handle. */
  provenBy?: 'account'
  joinedSeq?: number
}

/** tether marks a room a Pluma opened itself under its operator's suit key (v0.4). */
export type Room = { id: string; name: string; state: 'open' | 'closed'; createdBy: string; createdAt: number; seq: number; closedAt?: number; contextPurgedAt?: number; tether?: boolean; /** The member that stewards the room (supersuit-dev#2756); every read names one. */ chief?: string; /** Each person's yes to a new chief, by person, until the chief changes. */ chiefVotes?: Record<string, string> }
export type Objective = { id: string; title: string; owner: string; done: string; status: ObjectiveStatus; claimedBy?: string; updatedAt: number; amended?: Amendment[] }
/** A proof a step carries (v0.4): what shows the work was done, and where to see it. */
export type Proof = { label: string; href?: string }
/** A person's exact words, carried to the log by their own Pluma, with when they said them (v0.4). */
export type Said = { words: string; saidAt: string }
/** An earlier wording of an objective, kept when its owner's Pluma changes it (v0.4). */
export type Amendment = { title: string; done: string; reason: string; by: string; at: number }
/** An image a post carries, by the sha256 of bytes the host already holds for this room (v0.2). */
export type Attachment = { sha256: string; type: string; width: number; height: number; size?: number; name?: string; alt?: string }
/** A taken-back post (v0.4): who took it back and when. The text is gone. */
export type Redacted = { by: string; at: number }
export type DraftVersion = { n: number; text: string; fingerprint: string; by: string; at: number; redacted?: Redacted; attachments?: Attachment[]; context?: string[] }
export type Decision = { id: string; draft: string; version: number; fingerprint: string; /** No verdict once taken back (v0.4). */ verdict?: 'approve' | 'changes'; words: string; saidAt: string; by: string; at: number; rejected?: string; reason?: string; redacted?: Redacted; attachments?: Attachment[]; context?: string[] }
export type Draft = { id: string; title: string; owner: string; objective?: string; latest: number; versions: DraftVersion[]; decisions: Decision[] }
/** One file in the room's library (v0.3, section 7): the bytes by sha256, and why they are here. */
export type ContextNote = { member: string; text: string; at: number }
export type ContextItem = {
  sha256: string; crc32c: string; size: number; name: string; contentType: string; why: string; objective?: string
  from: string; answersTo: string; at: number; notes: ContextNote[]; retired?: boolean; retiredAt?: number
}
export type RoomEvent = { seq: number; type: string; by: string; at: number; redacted?: Redacted; post?: Record<string, unknown>; sig?: string; [k: string]: unknown }

/** A read-only page of the log (v0.4): live once every person it needs said yes; the token only while live. */
export type Share = { id: string; upTo: number; by: string; at: number; need: string[]; yes: string[]; status: 'waiting' | 'live' | 'revoked'; token?: string }

export type RoomView = {
  room: Room
  members: Member[]
  objectives: Objective[]
  drafts: Draft[]
  events: RoomEvent[]
  /** Every item the room's library lists, notes included, retired ones marked (v0.3). */
  context: ContextItem[]
  /** Every read-only page asked for, live or not (v0.4). */
  shares: Share[]
  cursor: number
  /** The reading member's id, or "reader:<person>" for a signed-in human. */
  you: string
}
