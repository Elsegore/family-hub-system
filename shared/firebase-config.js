/* Local config — starts in DEMO_MODE (localStorage, no Firebase needed).
   To go live: paste your Firebase web config below, create the member docs
   in Firestore (see firebase/DATA-MODEL.md + README step 2), then set
   DEMO_MODE: false. Never put the secret iCal link or family code here. */
window.FAMILY_HUB_CONFIG = {
  DEMO_MODE: false,
  FAMILY_ID: 'mcvay',
  FAMILY_NAME: 'McVay',
  CALENDAR_WORKER_URL: 'https://family-calendar.family-hub-calendar-worker.workers.dev',
  NOTIFY_WORKER_URL: 'https://family-hub-notify.family-hub-calendar-worker.workers.dev',
  MEDIA_WORKER_URL: '',
  firebase: {
    apiKey: 'AIzaSyCoRC5lGT4W3xvRqIlQL-_xb08fGofdTdw',
    authDomain: 'family-hub-f1b11.firebaseapp.com',
    projectId: 'family-hub-f1b11',
    storageBucket: 'family-hub-f1b11.firebasestorage.app',
    messagingSenderId: '991720384719',
    appId: '1:991720384719:web:a0d8f238ea166d9376afba'
  }
};
