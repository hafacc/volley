# volley

A turn-based chat app for two people: one message each, back and forth, through a private link.

## Setup

Replace `<project-id>` with your Firebase project's id throughout.

1. Create a Firebase project at https://console.firebase.google.com/, then upgrade it to the
   Blaze plan (TTL and Cloud Functions need it):
   https://console.firebase.google.com/project/<project-id>/overview?purchaseBillingPlan=metered
2. Turn on phone sign-in: open
   https://console.firebase.google.com/project/<project-id>/authentication/ and, on the
   **Sign-in method** tab, enable **Phone**.
3. Under **Authorized domains** at
   https://console.firebase.google.com/project/<project-id>/authentication/settings, add
   `volley.hafa.cc`. Keep `localhost` there for local development.
4. Create the database at https://console.firebase.google.com/project/<project-id>/firestore/:
   **Create database**, Native mode, location **nam5 (United States)**. It can't be changed
   later, and the notification function runs in `us-central1`, which is where nam5's triggers
   run; for another location, change the region in `functions/src/index.ts` to match.
5. Register a web app on the **General** tab of
   https://console.firebase.google.com/project/<project-id>/settings/general (**Add app** >
   Web), and paste the `firebaseConfig` it shows into `web/src/lib/firebase.ts`. Until then
   the app is browsable but sign-in is off.
6. Make the Web Push key: on the **Cloud Messaging** tab,
   https://console.firebase.google.com/project/<project-id>/settings/cloudmessaging, under
   **Web configuration** > **Web Push certificates**, click **Generate key pair**, and paste
   the key it shows into `VAPID_KEY` in `web/src/lib/firebase.ts`. Left blank, notifications
   stay hidden.
7. Point the CLI at the project and deploy the rules and indexes:

   ```sh
   firebase use --add <project-id>
   firebase deploy --only firestore
   ```

8. Deploy the notification function:

   ```sh
   (cd functions && npm ci)
   firebase deploy --only functions
   ```

9. Turn on TTL so expired messages are deleted:

   ```sh
   gcloud firestore fields ttls update expiresAt \
     --collection-group=messages --enable-ttl --project=<project-id>
   ```

10. At https://github.com/hafacc/volley/settings/pages, set **Source** to **GitHub Actions**,
    enter `volley.hafa.cc` as the **Custom domain**, save, and tick **Enforce HTTPS** once it
    is offered.
11. In the `hafa.cc` DNS zone, add a `CNAME` record from `volley` to `hafacc.github.io`.
12. Deploy by running the deploy workflow at
    https://github.com/hafacc/volley/actions/workflows/deploy.yml.
    Rules and the function are not part of it: redeploy them with steps 7 and 8.
