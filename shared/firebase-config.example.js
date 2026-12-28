/* Copy this file to firebase-config.js and paste YOUR Firebase web config.
   Firebase console -> Project settings -> Your apps -> Web app.
   The apiKey here is not a secret password; security comes from
   firebase/firestore.rules. Never put the secret iCal link or family
   code in this file. Leave DEMO_MODE true until Firebase is set up. */
window.FAMILY_HUB_CONFIG = {
  DEMO_MODE: true, // set to false for live Firebase sync
  FAMILY_ID: 'mcvay', // Firestore doc id under families/ (e.g. families/mcvay/...)
  FAMILY_NAME: 'McVay', // fallback until families/{FAMILY_ID} has a name field
  CALENDAR_WORKER_URL: '', // Cloudflare worker URL from calendar-worker/ (README step 4), no trailing slash needed
  NOTIFY_WORKER_URL: '', // Cloudflare worker URL from notifications-worker/ (push notifications), no trailing slash needed
  MEDIA_WORKER_URL: '', // Cloudflare worker URL from media-worker/ (photo uploads via KV), no trailing slash needed
  firebase: {
    apiKey: 'PASTE_ME',
    authDomain: 'PASTE_ME.firebaseapp.com',
    projectId: 'PASTE_ME',
    storageBucket: 'PASTE_ME.appspot.com',
    messagingSenderId: 'PASTE_ME',
    appId: 'PASTE_ME'
  }
};
