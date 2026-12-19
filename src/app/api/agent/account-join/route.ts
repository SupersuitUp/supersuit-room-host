import { getCtx } from '@/lib/server/ctx'
import { handle, json, body } from '@/lib/server/http'
import { redeemAccountInvite } from '@/lib/rooms/account-invites'
import { addressOf } from '@/lib/server/account-door'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// A person with a Supersuit account and no handle joins (v0.5): { request, sig }. The request carries the account
// server's statement and no sign-in. Nothing here is logged: the request holds the code.
export async function POST(req: Request) {
  return handle(async () => {
    const b = await body(req)
    const request = b.request && typeof b.request === 'object' ? (b.request as Record<string, unknown>) : {}
    return json(await redeemAccountInvite(await getCtx(), request, String(b.sig ?? ''), addressOf(req)))
  })
}
