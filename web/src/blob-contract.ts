/**
 * Frozen Dev builtin pins for blob get/put (ADR 0075).
 * Not on the graph.v1 allow-list — Designer authors proof.v1 activity nodes only.
 */

export const BLOB_GET_ACTIVITY_REF = {
  activity_id: "nexus.blob.get",
  version: "1.0.0",
  artifact_digest:
    "sha256:a86f5944891a10d2f8a25056db4b0d4d446baa2be18d0ff4636cd13df1316106",
} as const;

export const BLOB_PUT_ACTIVITY_REF = {
  activity_id: "nexus.blob.put",
  version: "1.0.0",
  artifact_digest:
    "sha256:35381f3fdf0a66ebee30213fe51bca17aaa4f14df6c814b332ce788abaadebe1",
} as const;

export const DEFAULT_BLOB_MAX_BYTES = 1_048_576;
export const HARD_BLOB_MAX_BYTES = 4_194_304;
