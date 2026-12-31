// Most photos in one message. With TARGET_BYTES this keeps a send under the
// server's 4.5 MB upload limit and Twilio's 5 MB message limit.
export const MAX_PHOTOS = 5;
const TARGET_BYTES = 700 * 1024;
const MAX_SIDE = 1600;

// Turns any picture the browser can open into a JPEG small enough to text.
// Redrawing it also drops hidden details such as the GPS location.
export async function preparePhoto(file: File): Promise<Blob> {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();

    let scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    for (let round = 0; round < 4; round++) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#fff"; // JPEG has no transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.85, 0.7, 0.55]) {
        const blob = await new Promise<Blob | null>((res) =>
          canvas.toBlob(res, "image/jpeg", quality)
        );
        if (blob && blob.size <= TARGET_BYTES) return blob;
      }
      scale *= 0.7;
    }
    throw new Error("Photo is too large");
  } finally {
    URL.revokeObjectURL(src);
  }
}
