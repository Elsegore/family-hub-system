/* Local config — starts in DEMO_MODE (localStorage, no Firebase needed).
   To go live: paste your Firebase web config below, create the member docs
   in Firestore (see firebase/DATA-MODEL.md + README step 2), then set
   DEMO_MODE: false. Never put the secret iCal link or family code here. */
window.FAMILY_HUB_CONFIG = {
  DEMO_MODE: true,
  FAMILY_ID: 'mcvay',
  FAMILY_NAME: 'McVay',
  CALENDAR_WORKER_URL: '',
  firebase: {
    apiKey: 'PASTE_ME',
    authDomain: 'PASTE_ME.firebaseapp.com',
    projectId: 'PASTE_ME',
    storageBucket: 'PASTE_ME.appspot.com',
    messagingSenderId: 'PASTE_ME',
    appId: 'PASTE_ME'
  }
};
