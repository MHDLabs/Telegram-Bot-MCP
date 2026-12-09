const encoder = new TextEncoder();

export async function deriveSecret(secret, purpose) {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new Error("A non-empty source secret is required.");
  }

  if (typeof purpose !== "string" || purpose.length === 0) {
    throw new Error("A non-empty secret purpose is required.");
  }

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const message = encoder.encode(
    "MHDLabs/Telegram-Bot-MCP/" + purpose + "/v1",
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, message),
  );

  let binary = "";
  for (const byte of signature) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

export function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") {
    return false;
  }

  let difference = left.length ^ right.length;
  const length = Math.max(left.length, right.length);

  for (let index = 0; index < length; index += 1) {
    const leftCode = left.charCodeAt(index % (left.length || 1));
    const rightCode = right.charCodeAt(index % (right.length || 1));
    difference |= leftCode ^ rightCode;
  }

  return difference === 0;
}
