// Who to contact for a forgotten password. Accounts have no email address, so the admin resets it by hand
// (Accounts page -> Reset password). This address is shown on the public site.
export const CONTACT_EMAIL = 'samiul.ss9@gmail.com'

/** A mailto: link with the subject filled in, and the username when it's known. */
export function resetRequestLink(username = ''): string {
  const subject = 'Movie Logs: password reset'
  const body = `Hi, I forgot my Movie Logs password. My username is: ${username.trim()}\n`
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
