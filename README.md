# Pickæway — 1v1 Reactive Prediction Battles

A real-time candlestick prediction battle game. Every round a candle forms on a live
chart — call **Green** or **Red** before the timer runs out. Speed and accuracy both
earn points.

**Live app:** https://zagonzai.github.io/Pick-way/

## Stack

- React 18 + Vite (no other UI dependencies — all styling is inline per the design system)
- Firebase Authentication (email/password) + Cloud Firestore for per-user match history
- Deployed to GitHub Pages from the `gh-pages` branch

## Run locally

```bash
npm install
npm run dev      # dev server
npm run build    # production build → dist/
npm run preview  # serve the production build locally
```

## Firebase setup (required to leave demo mode)

Until Firebase keys are configured, the app runs in **demo mode**: sign-up/login work,
but accounts and match history are stored only in the browser's localStorage.

To enable real auth + cloud-synced history:

1. Go to [Firebase Console](https://console.firebase.google.com) → **Add project** (free Spark plan is fine).
2. **Build → Authentication → Get started → Sign-in method → Email/Password → Enable.**
3. **Build → Firestore Database → Create database** (production mode), then set rules so each
   user can only read/write their own data:
   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{uid}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == uid;
       }
     }
   }
   ```
4. **Project settings → General → Your apps → Web app (</>)** → register the app and copy the config object.
5. Paste the config into [`public/firebase-config.js`](public/firebase-config.js):
   ```js
   window.__PICKAWAY_FIREBASE__ = {
     apiKey: "...",
     authDomain: "...",
     projectId: "...",
     storageBucket: "...",
     messagingSenderId: "...",
     appId: "...",
   };
   ```
6. **Authentication → Settings → Authorized domains** → add `zagonzai.github.io`.
7. Rebuild and redeploy (see below). Build-time env vars (`VITE_FIREBASE_*`) are also supported
   as an alternative to the runtime config file.

### Data model

```
users/{uid}                → { displayName, rewardWallet }
users/{uid}/matches/{id}   → one match entry (result, points, accuracy, chart-review snapshot)
```

## Deploy

The site is served from the `gh-pages` branch. To redeploy after changes:

```bash
npm run build
cd dist
git init -b gh-pages && git add -A && git commit -m "deploy"
git push -f https://github.com/Zagonzai/Pick-way.git gh-pages
```

(Or wire up any static host — Vercel/Netlify — the build output in `dist/` is fully static.
If hosting somewhere other than `https://<user>.github.io/Pick-way/`, adjust `base` in
[`vite.config.js`](vite.config.js).)
