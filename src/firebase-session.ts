import { getAuth, signInAnonymously, type User } from "firebase/auth";
import { getDatabase } from "firebase/database";
import { configureFirebase } from "./firebase";

let signingIn: Promise<User> | undefined;

export async function currentReader() {
  const auth = getAuth(configureFirebase());
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  signingIn ??= signInAnonymously(auth).then(result => result.user).finally(() => { signingIn = undefined; });
  return signingIn;
}

export function readerDatabase() {
  const url = import.meta.env.VITE_FIREBASE_DATABASE_URL;
  if (!url) throw new Error("Add the Firebase Realtime Database URL to enable saved books and phone pairing.");
  return getDatabase(configureFirebase(), url);
}
