<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { deleteUser, listUsers, resetPassword } from '@/api/account'
import type { AdminUser } from '@/types'
import { messageOf } from '@/utils/errors'

const accounts = ref<AdminUser[]>([])
const loading = ref(true)
const error = ref<string | null>(null)
const status = ref<string | null>(null)

// The row whose "Reset password" form is open.
const resetting = ref<number | null>(null)
const newPassword = ref('')
const busy = ref(false)

async function load() {
  loading.value = true
  error.value = null
  try {
    accounts.value = await listUsers()
  } catch (err) {
    error.value = messageOf(err)
  } finally {
    loading.value = false
  }
}
onMounted(load)

const joined = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' })

function openReset(account: AdminUser) {
  resetting.value = account.id
  newPassword.value = ''
  status.value = null
}

async function saveReset(account: AdminUser) {
  if (newPassword.value.length < 8 || busy.value) return
  busy.value = true
  status.value = null
  try {
    await resetPassword(account.id, { newPassword: newPassword.value })
    status.value = `New password set for ${account.username}, who is now signed out everywhere. Tell them the new password yourself.`
    resetting.value = null
  } catch (err) {
    status.value = messageOf(err)
  } finally {
    busy.value = false
  }
}

async function remove(account: AdminUser) {
  if (!window.confirm(`Delete ${account.username} and everything they saved? This can’t be undone.`)) return
  busy.value = true
  status.value = null
  try {
    await deleteUser(account.id)
    accounts.value = accounts.value.filter((a) => a.id !== account.id)
    status.value = `Deleted ${account.username}.`
  } catch (err) {
    status.value = messageOf(err)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section>
    <h1 class="page-title">Accounts</h1>
    <p class="page-lede">
      Everyone who has signed up. You can see how many movies each account saved, but not which ones.
    </p>

    <p v-if="status" class="notice status" role="status">{{ status }}</p>

    <p v-if="loading" class="notice">Loading accounts…</p>
    <div v-else-if="error" class="notice notice--error">
      <p>{{ error }}</p>
      <button type="button" class="btn" @click="load">Try again</button>
    </div>

    <table v-else class="accounts">
      <thead>
        <tr>
          <th scope="col">Username</th>
          <th scope="col">Joined</th>
          <th scope="col" class="num">Movies</th>
          <th scope="col"><span class="visually-hidden">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="account in accounts" :key="account.id">
          <th scope="row">{{ account.username }}<span v-if="account.isAdmin" class="badge">you</span></th>
          <td>{{ joined(account.createdAt) }}</td>
          <td class="num">{{ account.libraryCount }}</td>
          <td>
            <div v-if="!account.isAdmin" class="actions">
              <form v-if="resetting === account.id" class="reset" @submit.prevent="saveReset(account)">
                <label :for="`pw-${account.id}`" class="visually-hidden">New password for {{ account.username }}</label>
                <input
                  :id="`pw-${account.id}`"
                  v-model="newPassword"
                  class="field"
                  type="text"
                  autocomplete="off"
                  minlength="8"
                  maxlength="200"
                  placeholder="New password (8+ characters)"
                  autofocus
                />
                <button type="submit" class="btn btn--primary" :disabled="newPassword.length < 8 || busy">Set</button>
                <button type="button" class="btn btn--quiet" @click="resetting = null">Cancel</button>
              </form>
              <template v-else>
                <button type="button" class="btn" :disabled="busy" @click="openReset(account)">Reset password</button>
                <button type="button" class="btn btn--danger" :disabled="busy" @click="remove(account)">Delete</button>
              </template>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
.status { margin-bottom: 1.25rem; }
.accounts { width: 100%; max-width: 56rem; border-collapse: collapse; }
.accounts th, .accounts td { text-align: left; padding: 0.75rem 0.5rem; border-bottom: 1px solid var(--line); vertical-align: middle; }
.accounts thead th { color: var(--muted); font-weight: 500; font-size: 0.875rem; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; }
.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: flex-end; }
.reset { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
.reset .field { width: 16rem; }
.badge { margin-left: 0.5rem; font-size: 0.75rem; font-weight: 500; color: var(--muted); }
.btn--danger { color: var(--velvet); }
</style>
