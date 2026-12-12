function parseSignature(value: string) {
  const parts = Object.fromEntries(
    value
      .split(",")
      .map((part) => part.trim().split("=", 2))
      .filter(([key, item]) => key && item),
  );

  return {
    timestamp: parts.ts || "",
    signature: parts.v1 || "",
  };
}

export function bytesToHex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

const MAX_WEBHOOK_AGE_MS = 72 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export async function verifyMercadoPagoSignature(req: Request, secret: string) {
  const signatureHeader = req.headers.get("x-signature") || "";
  const requestId = req.headers.get("x-request-id") || "";
  const url = new URL(req.url);
  const dataId = (url.searchParams.get("data.id") || url.searchParams.get("id") || "").toLowerCase();
  const { timestamp, signature } = parseSignature(signatureHeader);

  if (!secret || !/^\d{1,40}$/.test(dataId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) return false;
  if (!/^(\d{10}|\d{13})$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)) return false;

  const signedAt = Number(timestamp) * (timestamp.length === 10 ? 1000 : 1);
  const age = Date.now() - signedAt;
  if (age > MAX_WEBHOOK_AGE_MS || age < -MAX_CLOCK_SKEW_MS) return false;

  const manifest = `id:${dataId};request-id:${requestId};ts:${timestamp};`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(manifest));
  return timingSafeEqual(bytesToHex(digest), signature.toLowerCase()) ? { paymentId: dataId, requestId } : false;
}
