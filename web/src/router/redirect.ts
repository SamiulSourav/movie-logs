/** Only same-site paths, so ?redirect= can't send someone to another website after signing in. */
export function safeRedirect(value: unknown): string {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\') && !value.startsWith('/login')
    ? value
    : '/search'
}
