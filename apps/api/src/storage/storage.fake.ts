import { createHmac, randomBytes } from "node:crypto";
import type {
  CompletedPart,
  ObjectHead,
  ObjectStorage,
  PutObjectInput,
  StorageProbeResult,
  StoredObject,
} from "./storage.types.js";
import {
  ObjectAlreadyExistsError,
  ObjectStorageError,
} from "./storage.types.js";

/** What the fake store answers when a URL is dereferenced (mirrors an HTTP GET). */
export interface FakeFetchResult {
  /** 200 (signed + present), 403 (unsigned / bad signature), 404 (absent key). */
  status: number;
  body: Buffer | null;
}

/** Query parameter carrying the fake's URL signature (mirrors `X-Amz-Signature`). */
const SIGNATURE_PARAM = "X-Fake-Signature";

/**
 * In-memory {@link ObjectStorage} (the boundary made testable, mirroring the IdP
 * fake). Bound when no S3 config is present (dev-stand without MinIO / a bare
 * unit boot) so `apps/api` starts and the non-storage flows run without object
 * storage.
 *
 * Contract parity (#842): the real bucket is PRIVATE, so the fake must not be
 * more permissive than real S3 — the unsigned-URL bug shipped past dev
 * verification precisely because the old fake happily "served" any URL shape.
 * `urlFor` therefore returns a **signed** URL (an HMAC token over the key,
 * mirroring a SigV4 presigned GET), and {@link fetchUrl} — the fake counterpart
 * of an HTTP GET against the store — denies a plain unsigned object path with
 * 403, exactly like the private prod bucket does.
 */
export class FakeObjectStorage implements ObjectStorage {
  private readonly objects = new Map<string, Buffer>();
  /** Per-instance signing secret — a URL from another instance never verifies. */
  private readonly secret = randomBytes(16).toString("hex");
  /** Open multipart uploads: storage upload id → key and the parts PUT so far. */
  private readonly multipart = new Map<
    string,
    { key: string; parts: Map<number, Buffer> }
  >();

  async put(input: PutObjectInput): Promise<StoredObject> {
    // Contract parity (#842 rule: the fake is never MORE permissive than real
    // S3) — `onlyIfAbsent` must reject a taken key here too, or the write-once
    // guarantee of 012-design §6 would hold in prod and silently not in tests.
    if (input.onlyIfAbsent && this.objects.has(input.key)) {
      throw new ObjectAlreadyExistsError(input.key);
    }
    this.objects.set(input.key, input.body);
    return { key: input.key, url: await this.urlFor(input.key) };
  }

  urlFor(key: string): Promise<string> {
    return Promise.resolve(
      `${this.baseUrlFor(key)}?${SIGNATURE_PARAM}=${this.sign(key)}`,
    );
  }

  exists(key: string): Promise<boolean> {
    return Promise.resolve(this.objects.has(key));
  }

  getBytes(key: string): Promise<Buffer | null> {
    return Promise.resolve(this.objects.get(key) ?? null);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  copy(sourceKey: string, targetKey: string): Promise<void> {
    const body = this.objects.get(sourceKey);
    // Contract parity with S3 CopyObject: an absent source is a failure.
    if (!body) {
      return Promise.reject(
        new ObjectStorageError(`copy source ${sourceKey} does not exist`),
      );
    }
    this.objects.set(targetKey, Buffer.from(body));
    return Promise.resolve();
  }

  /** The in-memory store is always reachable (002 EARS-3). */
  probe(): Promise<StorageProbeResult> {
    return Promise.resolve({ ok: true });
  }

  /**
   * Dereference a URL the way a browser GET against the real store would
   * (fake-only — for the real adapter the counterpart is a plain HTTP fetch):
   * missing/invalid signature → 403 (private bucket denies the unsigned shape),
   * absent object → 404, else 200 + bytes.
   */
  createMultipartUpload(key: string): Promise<string> {
    const uploadId = randomBytes(12).toString("hex");
    this.multipart.set(uploadId, { key, parts: new Map() });
    return Promise.resolve(uploadId);
  }

  presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
  ): Promise<string> {
    const path = `${key}?uploadId=${uploadId}&partNumber=${partNumber}`;
    return Promise.resolve(
      `${this.baseUrlFor(key)}?uploadId=${uploadId}&partNumber=${partNumber}&${SIGNATURE_PARAM}=${this.sign(path)}`,
    );
  }

  /**
   * The browser's part `PUT` against a {@link presignUploadPart} URL: answers
   * the part's ETag as S3 does, `403` for a bad signature, `404` for an
   * unknown upload.
   */
  putPart(
    url: string,
    body: Buffer,
  ): Promise<{ status: number; etag: string | null }> {
    const parsed = new URL(url);
    const key = decodeURIComponent(
      `${parsed.host}${parsed.pathname}`.replace(/^uploads\//, ""),
    );
    const uploadId = parsed.searchParams.get("uploadId") ?? "";
    const partNumber = Number(parsed.searchParams.get("partNumber"));
    const path = `${key}?uploadId=${uploadId}&partNumber=${partNumber}`;
    if (parsed.searchParams.get(SIGNATURE_PARAM) !== this.sign(path)) {
      return Promise.resolve({ status: 403, etag: null });
    }
    const upload = this.multipart.get(uploadId);
    if (!upload || upload.key !== key) {
      return Promise.resolve({ status: 404, etag: null });
    }
    upload.parts.set(partNumber, Buffer.from(body));
    return Promise.resolve({ status: 200, etag: fakeEtag(body) });
  }

  completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly CompletedPart[],
  ): Promise<void> {
    const upload = this.multipart.get(uploadId);
    if (!upload || upload.key !== key) {
      return Promise.reject(new ObjectStorageError("NoSuchUpload (HTTP 404)"));
    }
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    const buffers: Buffer[] = [];
    for (const part of ordered) {
      const body = upload.parts.get(part.partNumber);
      // Contract parity with S3: a part never uploaded, or a wrong ETag, fails the completion.
      if (!body || fakeEtag(body) !== part.etag) {
        return Promise.reject(new ObjectStorageError("InvalidPart (HTTP 400)"));
      }
      buffers.push(body);
    }
    this.objects.set(key, Buffer.concat(buffers));
    this.multipart.delete(uploadId);
    return Promise.resolve();
  }

  abortMultipartUpload(_key: string, uploadId: string): Promise<void> {
    this.multipart.delete(uploadId);
    return Promise.resolve();
  }

  /** Whether a multipart upload is still open (a test reads the sweep's abort). */
  hasOpenMultipart(uploadId: string): boolean {
    return this.multipart.has(uploadId);
  }

  head(key: string): Promise<ObjectHead | null> {
    const body = this.objects.get(key);
    return Promise.resolve(
      body ? { sizeBytes: body.length, etag: fakeEtag(body) } : null,
    );
  }

  fetchUrl(url: string): Promise<FakeFetchResult> {
    const parsed = new URL(url);
    const key = decodeURIComponent(
      `${parsed.host}${parsed.pathname}`.replace(/^uploads\//, ""),
    );
    if (parsed.searchParams.get(SIGNATURE_PARAM) !== this.sign(key)) {
      return Promise.resolve({ status: 403, body: null });
    }
    const body = this.objects.get(key) ?? null;
    return Promise.resolve(
      body ? { status: 200, body } : { status: 404, body: null },
    );
  }

  /** The unsigned object path — the shape the store DENIES (test seam, #842). */
  baseUrlFor(key: string): string {
    return `memory://uploads/${key}`;
  }

  private sign(key: string): string {
    return createHmac("sha256", this.secret).update(key).digest("hex");
  }
}

function fakeEtag(body: Buffer): string {
  return `"${createHmac("md5", "etag").update(body).digest("hex")}"`;
}
