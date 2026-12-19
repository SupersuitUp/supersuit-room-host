import { getCtx } from '@/lib/server/ctx'
import { handle, json, body } from '@/lib/server/http'
import { cancelAccountInvite } from '@/lib/rooms/account-invites'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The account server closes an invite here before it makes a replacement (v0.5). Its proof is its own signature.
export async function POST(req: Request) {
  return handle(async () => json(await cancelAccountInvite(await getCtx(), (await body(req)).cancel)))
}
