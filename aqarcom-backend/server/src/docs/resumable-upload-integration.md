# Resumable tender document uploads

This guide describes the existing chunked-upload workflow, including recovery after a connection loss. All API paths below are relative to `/api/v1`. Use an access token for an active project owner account. Upload sessions belong to the user who created them.

## 1. Initialize

Call `POST /uploads` with a JSON body, for example:

```json
{
  "fileName": "specification.pdf",
  "mimeType": "application/pdf",
  "totalSize": 150000,
  "chunkSize": 65536
}
```

All four fields are required. The file name is at most 255 characters; sizes are positive integer byte counts, and the chunk size must be at least 65536 bytes. Accepted MIME types are `application/pdf`, `application/msword`, and `application/vnd.openxmlformats-officedocument.wordprocessingml.document`. Read the configured upper limits from `GET /meta` (fields `data.limits.tenderDocMaxMb` and `data.limits.uploadChunkMaxMb`); each MB is 1048576 bytes in the service.

HTTP 201 returns a success envelope containing the session in `data`. Save its `id`, `chunkSize`, `totalChunks`, and `expiresAt`. The session expires 24 hours after creation; uploading a chunk does not extend this deadline.

## 2. Send and resume chunks

For each zero-based index, call `PUT /uploads/{id}/chunks/{index}` with raw bytes (`Content-Type: application/octet-stream`) or a multipart file field named `chunk`.

For the example above, the server expects three chunks:

| Index | Byte offset in original file | Expected length |
| --- | ---: | ---: |
| 0 | 0 | 65536 |
| 1 | 65536 | 65536 |
| 2 | 131072 | 18928 |

The final chunk length is `totalSize - chunkSize * (totalChunks - 1)`; every other chunk must match the configured chunk size for the session exactly.

HTTP 200 returns the updated session. Chunks can arrive out of order. Retrying the same index overwrites its stored bytes, while the database records the index only once using `$addToSet`. Always retry with the original bytes; the chunk handler does not compare their contents against a checksum.

After interruption, call `GET /uploads/{id}` and send only the indexes in `data.missingChunks`. Treat `data.complete: true` as confirmation that all indexes have been received, not that a tender document has been created.

## 3. Attach the completed upload

Call `POST /tenders/{id}/documents` with JSON containing `uploadId` (the completed session ID) and optionally `note`. Do not send a direct multipart file in the same request: the controller prefers the file if present.

The tender service requires ownership and a draft or open tender; an open tender must still be before its deadline. It checks the assembled file's actual type and size, stores the document encrypted, and creates a new document version. HTTP 201 is the successful document creation response.

**Recovery boundary:** the upload service marks the session consumed and removes its temporary parts before the tender service finishes attaching the document. Therefore, attachment failures may leave the upload unavailable for reuse. If the attachment response is lost, inspect `GET /tenders/{id}/documents` before trying again to avoid accidentally creating a second version. If no document was created and the upload is consumed, initialize a new upload. Completion of the chunk transfer alone does not guarantee successful attachment.

## Troubleshooting

| Error code | HTTP | Client action |
| --- | ---: | --- |
| CHUNK_INDEX_INVALID | 400 | Use an index within the session's range. |
| CHUNK_SIZE_MISMATCH | 400 | Recompute the byte slice; inspect expected and received lengths in error details. |
| CHUNK_TOO_LARGE | 400 | Initialize with a chunk size within the configured limit. |
| NO_CHUNK | 400 | Send raw bytes or the multipart chunk field. |
| UPLOAD_INCOMPLETE | 400 | Query status and send remaining chunks. |
| UPLOAD_NOT_FOUND | 404 | Check ownership, expiration and whether the upload was consumed; start a new upload if necessary. |
| FILE_TOO_LARGE | 413 | Use a document within the configured size limit. |
| UNSUPPORTED_FILE_TYPE | 415 | Use a supported document format. |

## Suggested manual integration checks

Use a disposable test environment, an active project owner, an owned draft tender, and a valid PDF. These are proposed checks, not results of an executed test suite.

- Upload a chunk out of order, query status, and confirm only the remaining indexes are listed.
- Retry an identical chunk and confirm its index is recorded once.
- Send a short non-final chunk and confirm the size-mismatch error.
- Complete and attach the file, then download the latest document and compare its bytes with the original.
- Confirm another active project owner cannot access the session and a consumed session cannot be queried again.

## Implementation references

- [Upload routes](../routes/upload.routes.js)
- [Upload controller](../controllers/upload.controller.js)
- [Upload service](../services/upload.service.js)
- [Upload session model](../models/UploadSession.js)
- [Request validators](../validators/index.js)
- [Tender controller](../controllers/tender.controller.js) and [tender service](../services/tender.service.js)
