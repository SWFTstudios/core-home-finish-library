/** An in-memory stand-in for an R2 bucket: put / get / head / delete, enough for the file routes. */
type Stored = {
  bytes: Uint8Array;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
  httpEtag: string;
};

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value && typeof (value as Blob).arrayBuffer === "function") return new Uint8Array(await (value as Blob).arrayBuffer());
  return new Uint8Array(await new Response(value as ReadableStream).arrayBuffer());
}

export function createFakeR2() {
  const objects = new Map<string, Stored>();
  let n = 0;
  const view = (key: string, o: Stored, withBody: boolean) => ({
    key,
    size: o.bytes.byteLength,
    httpEtag: o.httpEtag,
    httpMetadata: o.httpMetadata ?? {},
    customMetadata: o.customMetadata ?? {},
    ...(withBody ? { body: new Response(o.bytes).body } : {}),
  });
  const bucket = {
    async put(key: string, value: unknown, opts: { httpMetadata?: Stored["httpMetadata"]; customMetadata?: Record<string, string> } = {}) {
      objects.set(key, { bytes: await toBytes(value), ...opts, httpEtag: `"etag-${++n}"` });
      return view(key, objects.get(key)!, false);
    },
    async get(key: string) {
      const o = objects.get(key);
      return o ? view(key, o, true) : null;
    },
    async head(key: string) {
      const o = objects.get(key);
      return o ? view(key, o, false) : null;
    },
    async list() {
      return { objects: [...objects].map(([key, o]) => view(key, o, false)), truncated: false };
    },
    async delete(key: string | string[]) {
      for (const k of Array.isArray(key) ? key : [key]) objects.delete(k);
    },
  };
  return { bucket: bucket as unknown as R2Bucket, objects };
}
