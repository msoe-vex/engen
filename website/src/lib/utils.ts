/**
 * Utility functions for the Engineering Notebook.
 */

/**
 * Generates a UUID v7 (time-ordered).
 */
export function generateUUID(): string {
  const timestamp = Date.now();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  // 48-bit timestamp (big-endian)
  bytes[0] = (timestamp / 0x10000000000) & 0xff;
  bytes[1] = (timestamp / 0x100000000) & 0xff;
  bytes[2] = (timestamp / 0x1000000) & 0xff;
  bytes[3] = (timestamp / 0x10000) & 0xff;
  bytes[4] = (timestamp / 0x100) & 0xff;
  bytes[5] = timestamp & 0xff;

  // Version 7 (0111) in the high 4 bits of bytes[6]
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  // Variant 1 (10) in the high 2 bits of bytes[8]
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  return Array.from(bytes)
    .map((b, i) => {
      const s = b.toString(16).padStart(2, "0");
      return (i === 4 || i === 6 || i === 8 || i === 10) ? "-" + s : s;
    })
    .join("");
}

/**
 * Generates a SHA-256 hash of the given content.
 * Useful for deduplicating assets.
 */
export async function hashContent(content: string | ArrayBuffer): Promise<string> {
  const data = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Extracts the file extension from a base64 data URL.
 */
export function getExtensionFromDataUrl(dataUrl: string): string {
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,/);
  if (match) {
    const type = match[1].toLowerCase();
    if (type === "svg+xml") return "svg";
    if (type === "jpeg") return "jpg";
    return type;
  }
  return "png";
}
/**
 * Maps a file path or extension to a proper mime type.
 */
export function getMimeTypeFromExtension(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  switch (ext) {
    case "svg": return "image/svg+xml";
    case "jpg":
    case "jpeg": return "image/jpeg";
    case "png": return "image/png";
    case "gif": return "image/gif";
    case "webp": return "image/webp";
    default: return "image/png"; // Fallback
  }
}

/**
 * Converts an SVG data URL to a PNG data URL in the browser.
 */
export async function convertSvgToPng(svgDataUrl: string, scale: number = 2): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      // Use scale to ensure high quality (SVGs are vectors, so we can upscale)
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error("Could not get canvas context"));
        return;
      }
      // Draw image directly to canvas (supports transparency if SVG is transparent)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error("Failed to load SVG image for conversion"));
    img.src = svgDataUrl;
  });
}

/**
 * Compress an image (given as a data URL) to a JPEG data URL.
 * - Resizes to `maxWidth` if image is wider than that.
 * - Fills a white background to flatten transparency (useful for PDFs on white paper).
 * - Returns both the JPEG data URL and the raw base64 payload.
 */
export async function compressImageToJpeg(dataUrl: string, maxWidth = 1920, quality = 0.8): Promise<{ dataUrl: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / img.width);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not get canvas context'));
          return;
        }
        // White background to flatten transparency for PDF/print
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const out = canvas.toDataURL('image/jpeg', quality);
        resolve({ dataUrl: out, base64: out.split(',')[1] });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Failed to load image for compression'));
    img.crossOrigin = 'anonymous';
    img.src = dataUrl;
  });
}

/**
 * Formats a Date object (or current date) as YYYY-MM-DD in the local timezone.
 */
export function getLocalDateString(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Parse a stored YYYY-MM-DD as a local calendar date (no UTC shift). */
export function parseYmdLocal(dateStr: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Compact month/day for explorer sidebar — uses the browser locale
 * (e.g. 10/17 vs 17/10), not a hard-coded MM-DD slice.
 */
export function formatEntryListDate(dateStr: string): string {
  if (!dateStr) return "";
  const date = parseYmdLocal(dateStr);
  if (!date) return dateStr.slice(5) || dateStr;
  return date.toLocaleDateString(undefined, { month: "numeric", day: "numeric" });
}

/**
 * Formats a date string into "Month YYYY" (e.g. "September 2024")
 */
export function formatDateMonthYear(dateStr: string): string {
  if (!dateStr) return "";
  try {
    // Handle YYYY-MM-DD format carefully to avoid timezone shifts
    const parts = dateStr.split('-');
    if (parts.length >= 2) {
      const year = parseInt(parts[0]);
      const month = parseInt(parts[1]) - 1;
      const date = new Date(year, month);
      return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    }
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  } catch {
    return dateStr;
  }
}

