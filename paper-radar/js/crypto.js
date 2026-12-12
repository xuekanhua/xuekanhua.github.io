const REMEMBERED_KEY_STORAGE_ID = "paperradar.rememberedKey.v1";

let nodeGunzipSync = null;
if (typeof process !== "undefined" && process.versions?.node) {
  try {
    const zlibMod = await import("node:zlib");
    nodeGunzipSync = zlibMod.gunzipSync;
  } catch {
    nodeGunzipSync = null;
  }
}

function base64ToUint8Array(b64) {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function deriveVaultKey(subtle, passphrase, saltBytes, iterations, extractable = false) {
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: saltBytes,
      iterations,
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    extractable,
    ["decrypt"]
  );
}

export async function decompressGzipWithWebStream(plainBuffer) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("当前运行环境不支持 DecompressionStream('gzip') 解压。");
  }
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(plainBuffer instanceof Uint8Array ? plainBuffer : new Uint8Array(plainBuffer))
    .then(() => writer.close());

  const reader = ds.readable.getReader();
  const chunks = [];
  let totalLength = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLength += value.byteLength;
  }
  await writePromise;

  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

async function decodePlaintextBytes(plainBuffer, compression) {
  if (!compression || compression === "none") {
    return new TextDecoder("utf-8").decode(plainBuffer);
  }
  if (compression !== "gzip") {
    throw new Error(`不支持的密文包压缩格式 (${compression})。`);
  }
  if (typeof nodeGunzipSync === "function") {
    const bytes = plainBuffer instanceof Uint8Array ? plainBuffer : new Uint8Array(plainBuffer);
    return new TextDecoder("utf-8").decode(nodeGunzipSync(bytes));
  }
  return decompressGzipWithWebStream(plainBuffer);
}

export async function decryptVaultWithKey(subtle, cryptoKey, envelope) {
  const ivBytes = base64ToUint8Array(envelope.iv);
  const ciphertextBytes = base64ToUint8Array(envelope.ciphertext);
  const plainBuffer = await subtle.decrypt(
    {
      name: "AES-GCM",
      iv: ivBytes,
    },
    cryptoKey,
    ciphertextBytes
  );
  const decodedText = await decodePlaintextBytes(plainBuffer, envelope.compression);
  return JSON.parse(decodedText);
}

export async function unlockVaultWithPassphrase(cryptoImpl, envelope, passphrase, extractable = false) {
  if (!envelope || envelope.version !== 1 || envelope.cipher !== "AES-256-GCM") {
    throw new Error("不支持的密文包格式或版本。");
  }
  const subtle = cryptoImpl?.subtle;
  if (!subtle) {
    throw new Error("当前运行环境不支持 WebCrypto 解密。");
  }
  const saltBytes = base64ToUint8Array(envelope.salt);
  const key = await deriveVaultKey(subtle, passphrase, saltBytes, envelope.iterations, extractable);
  const payload = await decryptVaultWithKey(subtle, key, envelope);
  return { payload, key };
}

export async function persistDerivedVaultKey(cryptoImpl, storage, cryptoKey, envelope) {
  if (!storage || !cryptoImpl?.subtle) return;
  const exportedJwk = await cryptoImpl.subtle.exportKey("jwk", cryptoKey);
  storage.setItem(
    REMEMBERED_KEY_STORAGE_ID,
    JSON.stringify({
      version: 1,
      salt: envelope.salt,
      jwk: exportedJwk,
    })
  );
}

export function clearPersistedVaultKey(storage) {
  storage?.removeItem(REMEMBERED_KEY_STORAGE_ID);
}

export async function tryUnlockWithPersistedKey(cryptoImpl, storage, envelope) {
  if (!storage || !cryptoImpl?.subtle || !envelope) return null;
  const raw = storage.getItem(REMEMBERED_KEY_STORAGE_ID);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1 || parsed.salt !== envelope.salt || !parsed.jwk) {
      clearPersistedVaultKey(storage);
      return null;
    }
    const importedKey = await cryptoImpl.subtle.importKey(
      "jwk",
      parsed.jwk,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    return await decryptVaultWithKey(cryptoImpl.subtle, importedKey, envelope);
  } catch {
    clearPersistedVaultKey(storage);
    return null;
  }
}
