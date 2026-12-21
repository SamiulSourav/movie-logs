<script setup lang="ts">
import { CONTACT_EMAIL, resetRequestLink } from '@/contact'
</script>

<template>
  <aside class="privacy" aria-labelledby="privacy-heading">
    <h2 id="privacy-heading" class="privacy__title">Privacy</h2>
    <ul>
      <li>Your library, ratings and notes are private. Only you can see them.</li>
      <li>
        The site admin can see your username, when you joined and how many movies you’ve saved, but not which ones.
      </li>
      <li>
        There’s no email address on your account, so a forgotten password can’t be reset automatically. Pick one
        you’ll remember. If you do forget it, email <a :href="resetRequestLink()">{{ CONTACT_EMAIL }}</a> with your
        username and the admin will set a new one.
      </li>
      <li>Deleting your account deletes everything in it, straight away.</li>
    </ul>
  </aside>
</template>

<style scoped>
.privacy { max-width: 38rem; margin-top: 2.5rem; padding-top: 1.5rem; border-top: 1px solid var(--line); color: var(--muted); font-size: 0.9375rem; }
.privacy__title { font-size: 1rem; margin-bottom: 0.5rem; color: inherit; }
.privacy a { font-weight: 600; }
.privacy ul { margin: 0; padding-left: 1.25rem; display: grid; gap: 0.375rem; }
</style>
