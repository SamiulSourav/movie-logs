// Password hashing with PBKDF2-SHA256 from WebCrypto, which both Node and Cloudflare Workers have built in.
// Stored as "pbkdf2-sha256$<iterations>$<salt>$<hash>" (base64), so the iteration count can change later
// without breaking existing accounts: each hash is checked with the count it was made with.

// 100,000 is the most Cloudflare Workers allows. It takes about 12 ms of CPU: slow enough to make
// guessing a leaked hash expensive, fast enough for a sign-in.
const ITERATIONS = 100_000
const SCHEME = 'pbkdf2-sha256'

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0))

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
  return new Uint8Array(bits)
}

/** Constant time, so response timing doesn't reveal how much of a guess matched. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `${SCHEME}$${ITERATIONS}$${toBase64(salt)}$${toBase64(await derive(password, salt, ITERATIONS))}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iterations, salt, hash] = stored.split('$')
  const count = Number(iterations)
  if (scheme !== SCHEME || !Number.isSafeInteger(count) || count < 1 || !salt || !hash) return false
  return sameBytes(await derive(password, fromBase64(salt), count), fromBase64(hash))
}

// Checked against when the username doesn't exist, so a wrong username takes as long as a wrong password
// and response times don't reveal which usernames are taken.
let decoy: Promise<string> | null = null
export async function spendTimeLikeAVerify(password: string): Promise<void> {
  decoy ??= hashPassword('decoy password that matches nothing')
  await verifyPassword(password, await decoy)
}
