import { getCtx } from '@/lib/server/ctx'
import { handle, json } from '@/lib/server/http'
import { accountNonce } from '@/lib/rooms/account-invites'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A nonce for an account statement (v0.5). It proves itself, so this writes nothing.
export async function POST() {
  return handle(async () => json(accountNonce(await getCtx())))
}
