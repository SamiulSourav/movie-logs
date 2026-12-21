<script setup lang="ts">
import { computed, ref } from 'vue'
import { changePassword, deleteAccount } from '@/api/account'
import PrivacyNote from '@/components/PrivacyNote.vue'
import { useAuthStore } from '@/stores/auth'
import { messageOf } from '@/utils/errors'

const auth = useAuthStore()

// Change password
const current = ref('')
const next = ref('')
const again = ref('')
const saving = ref(false)
const saveError = ref<string | null>(null)
const saved = ref(false)
const mismatch = computed(() => again.value !== '' && again.value !== next.value)
const canSave = computed(() => current.value && next.value.length >= 8 && again.value === next.value && !saving.value)

async function savePassword() {
  if (!canSave.value) return
  saving.value = true
  saveError.value = null
  saved.value = false
  try {
    await changePassword({ currentPassword: current.value, newPassword: next.value })
    current.value = next.value = again.value = ''
    saved.value = true
  } catch (err) {
    saveError.value = messageOf(err)
  } finally {
    saving.value = false
  }
}

// Delete account
const deletePassword = ref('')
const deleting = ref(false)
const deleteError = ref<string | null>(null)

async function removeAccount() {
  if (!deletePassword.value || deleting.value) return
  if (!window.confirm('Delete your account, your library, ratings and notes? This can’t be undone.')) return
  deleting.value = true
  deleteError.value = null
  try {
    await deleteAccount({ password: deletePassword.value })
    auth.leave()
  } catch (err) {
    deleteError.value = messageOf(err)
    deleting.value = false
  }
}
</script>

<template>
  <section class="account">
    <h1 class="page-title">Your account</h1>
    <p class="page-lede">Signed in as <strong>{{ auth.user?.username }}</strong>.</p>

    <template v-if="auth.isAdmin">
      <p class="notice">
        This is the built-in admin account. It owns everything saved before accounts existed, and it can’t be deleted.
        Its password is the <code>APP_PASSWORD</code> secret: change it with
        <code>npx wrangler secret put APP_PASSWORD</code> (locally, in <code>server/.env</code>).
      </p>
      <p class="notice"><RouterLink to="/admin">Manage accounts</RouterLink></p>
    </template>

    <template v-else>
      <form class="account__form" @submit.prevent="savePassword">
        <h2 class="account__heading">Change password</h2>
        <p class="notice">Other devices signed in to this account are signed out.</p>
        <label for="current" class="account__label">Current password</label>
        <input id="current" v-model="current" class="field" type="password" autocomplete="current-password" required />
        <label for="next" class="account__label">New password</label>
        <input id="next" v-model="next" class="field" type="password" autocomplete="new-password" minlength="8" maxlength="200" required />
        <label for="again" class="account__label">New password again</label>
        <input id="again" v-model="again" class="field" type="password" autocomplete="new-password" required :aria-invalid="mismatch" />
        <p v-if="mismatch" class="notice notice--error">The new passwords don’t match.</p>
        <button type="submit" class="btn btn--primary" :disabled="!canSave">{{ saving ? 'Saving…' : 'Change password' }}</button>
        <p v-if="saved" class="notice" role="status">Password changed.</p>
        <p v-if="saveError" class="notice notice--error" role="alert">{{ saveError }}</p>
      </form>

      <form class="account__form account__form--danger" @submit.prevent="removeAccount">
        <h2 class="account__heading">Delete account</h2>
        <p class="notice">Deletes your account and everything in it: your library, ratings, notes and suggestions.</p>
        <label for="delete-password" class="account__label">Password</label>
        <input id="delete-password" v-model="deletePassword" class="field" type="password" autocomplete="current-password" required />
        <button type="submit" class="btn" :disabled="!deletePassword || deleting">
          {{ deleting ? 'Deleting…' : 'Delete my account' }}
        </button>
        <p v-if="deleteError" class="notice notice--error" role="alert">{{ deleteError }}</p>
      </form>
    </template>

    <PrivacyNote />
  </section>
</template>

<style scoped>
.account { max-width: 38rem; }
.account__form { display: grid; gap: 0.5rem; max-width: 24rem; margin-bottom: 2.5rem; }
.account__heading { font-size: 1.25rem; margin-bottom: 0.25rem; }
.account__label { font-weight: 600; margin-top: 0.5rem; }
.account__form .btn { justify-self: start; margin-top: 0.5rem; }
.account__form--danger .btn { color: var(--velvet); border-color: currentColor; }
code { font-size: 0.875em; }
</style>
