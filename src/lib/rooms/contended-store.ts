// TESTS ONLY. The memory store with the one rule the vendored Firestore double does not model: contention. A
// transaction commits only while everything it read is unchanged, and runs again otherwise, as Firestore does. Without
// it the last writer wins, and two joins at once would both pass.
import { MemoryStore } from './memory-store'
import type { Tx } from './store'

export class ContendedStore extends MemoryStore {
  retries = 0
  /** Called once, after the next transaction's rules ran and before it commits: where a slow request is overtaken. */
  beforeCommit: (() => Promise<void>) | null = null
  private gate: Promise<void> = Promise.resolve()

  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const RETRY = Symbol('retry')
    for (let i = 0; i < 8; i++) {
      const reads: [string, string][] = []
      let open = () => {}
      try {
        return await super.transaction(async (tx) => {
          const stale = async () => { for (const [p, was] of reads) if (JSON.stringify(await this.get(p)) !== was) return true; return false }
          let out: T
          // Firestore's reads are of one moment, so a refusal drawn from two moments is not a refusal: run it again.
          try { out = await fn({ ...tx, get: async (p) => { const d = await tx.get(p); reads.push([p, JSON.stringify(d)]); return d } }) } catch (e) { if (await stale()) throw RETRY; throw e }
          const hook = this.beforeCommit; this.beforeCommit = null
          if (hook) await hook()
          const mine = this.gate
          this.gate = new Promise((r) => { open = r })
          await mine
          if (await stale()) throw RETRY
          return out
        })
      } catch (e) { if (e !== RETRY) throw e; this.retries++ } finally { open() }
    }
    throw new Error('10 ABORTED: Too much contention on these documents.')
  }
}
