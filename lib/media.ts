import type { SupabaseClient } from "@supabase/supabase-js";

// Server-side storage for photos sent from the app. Twilio can only send a
// photo it can download from a link, so each one goes into a private Supabase
// bucket and Twilio gets a temporary signed link to it.
const BUCKET = "chat-media";
const PREFIX = "storage:"; // marks our own files in messages.media_urls
const LINK_SECONDS = 24 * 60 * 60; // long enough if Twilio queues the message

export const MAX_PHOTO_BYTES = 1024 * 1024;

// Saves one JPEG. `ref` goes in messages.media_urls, `url` goes to Twilio.
export async function savePhoto(
  admin: SupabaseClient,
  companyId: string,
  data: Buffer
): Promise<{ ref: string; url: string }> {
  const path = `${companyId}/${crypto.randomUUID()}.jpg`;
  const put = () =>
    admin.storage.from(BUCKET).upload(path, data, { contentType: "image/jpeg" });

  let { error } = await put();
  if (error && /bucket not found/i.test(error.message)) {
    // First photo ever: create the bucket. Private, so links must be signed.
    await admin.storage.createBucket(BUCKET, { public: false });
    ({ error } = await put());
  }
  if (error) throw error;

  const { data: link, error: linkError } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(path, LINK_SECONDS);
  if (linkError || !link) throw linkError ?? new Error("No link");
  return { ref: PREFIX + path, url: link.signedUrl };
}

export function isStoredPhoto(ref: string): boolean {
  return ref.startsWith(PREFIX);
}

// Only opens files that belong to the message's own company.
export async function openStoredPhoto(
  admin: SupabaseClient,
  companyId: string,
  ref: string
): Promise<Blob | null> {
  const path = ref.slice(PREFIX.length);
  if (!path.startsWith(`${companyId}/`) || path.includes("..")) return null;
  const { data } = await admin.storage.from(BUCKET).download(path);
  return data;
}
