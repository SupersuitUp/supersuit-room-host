import 'server-only'
import type { AccountDoor } from '@/lib/rooms/account-invites'

/**
 * The account server's public signing keys, by key id, pinned here so that no setting and no answer can change whom this
 * host believes (Protocol v0.5, section 9). Two can stand at once while one replaces the other. EMPTY until a founder
 * makes the first key: until then this host refuses every account invite.
 */
export const ACCOUNT_KEYS: Readonly<Record<string, string>> = Object.freeze({})

const ACCOUNT_SERVER = 'https://freedom.continentalworks.ai'

/** The door in production, or undefined while a key is missing. ROOMS_HOST_KEY is this host's own signing key (pkcs8, base64url). */
export function accountDoor(env: Record<string, string | undefined>, keys = ACCOUNT_KEYS, fetchImpl: typeof fetch = fetch): AccountDoor | undefined {
  if (!env.ROOMS_HOST_KEY || !Object.keys(keys).length) return undefined
  return {
    keys: { ...keys }, hostKey: env.ROOMS_HOST_KEY,
    confirm: async (body) => {
      const r = await fetchImpl(`${ACCOUNT_SERVER}/api/suit/tether/confirm`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) })
      if (r.status === 409) return null // its no
      if (!r.ok) throw new Error(`the account server answered ${r.status}`)
      return ((await r.json()) as { answer: Record<string, unknown> }).answer
    },
  }
}

/** The caller's network address, as the platform in front of this host reports it. Kept only as a hash, for the rate limit. */
export const addressOf = (req: Request) => req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown'
