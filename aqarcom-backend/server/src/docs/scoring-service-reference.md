# Scoring Service Reference

## 1. Purpose and responsibility

AqarCom's scoring service is a Python/FastAPI microservice that evaluates tender bids using the Weighted Sum Model (WSM). It is the primary scoring engine called by the Node.js backend when a tender closes with active, non-withdrawn bids.

The service is computational only: the Python application does not connect to MongoDB or read/write application records. The Node.js backend remains responsible for loading bids, selecting the frozen tender weights, storing evaluation results, updating the tender state, and notifying the tender owner.

Relevant implementation:
- `scoring-service/app/main.py`
- `scoring-service/app/wsm.py`
- `server/src/services/evaluation/engines.js`
- `server/src/services/evaluation/evaluator.js`
- `server/src/services/evaluation/wsm.js`
- `server/src/services/lifecycle.service.js`

## 2. Technology and runtime

The service uses:
- Python 3.12 in the supplied Docker image.
- FastAPI for the HTTP API.
- Pydantic 2 for request validation and response models.
- NumPy and pandas for numeric normalisation and tabular score calculation.
- Uvicorn as the ASGI server.

Pinned Python dependencies are listed in `scoring-service/requirements.txt`. The Dockerfile installs those dependencies, copies the `app` package, exposes port `8001`, and starts Uvicorn on `0.0.0.0:8001`.

The application object is `app.main:app`. The interactive FastAPI documentation is available at `/docs` when the service is running.

## 3. HTTP endpoints

### Health check

- Method: `GET`
- Path: `/health`
- Authentication: none in the current implementation.
- Successful response:

```json
{ "status": "ok" }
```

This endpoint reports that the FastAPI application is responding. It does not check MongoDB or the Node.js backend; the scoring service has no database connection.

### Evaluate bids

- Method: `POST`
- Path: `/v1/evaluate`
- Authentication header: `X-Internal-Key`
- Successful response model: `EvaluateResponse`

The endpoint is protected by the `require_internal_key` dependency. A missing or incorrect key produces HTTP `401` with the detail `invalid internal key`.

The endpoint accepts the bids and weights in the request body, calls `rank_bids`, and returns the ranked shortlist. It does not persist the results.

## 4. Request contract and validation

The request contains three top-level fields:

| Field | Type | Rule |
|---|---|---|
| `bids` | Array of `BidIn` | Bid IDs must be unique. An empty array is accepted by the current model and produces an empty result list. |
| `weights` | `Weights` object | Price and duration weights are integers from 0 to 100 and must sum to exactly 100. |
| `top_n` | Integer | Defaults to 5; minimum 1 and maximum 50. |

Each bid contains:

| Field | Type | Rule |
|---|---|---|
| `id` | String | Identifier returned unchanged in the result. |
| `price` | Number | Must be strictly greater than zero. |
| `duration` | Integer | Execution duration in days; must be strictly greater than zero. |
| `submitted_at` | Date-time | Parsed as a Pydantic datetime and returned as an ISO date-time string. |

The weights object contains `price` and `duration`. The model rejects values outside the 0–100 range and rejects any pair whose sum is not exactly 100.

Invalid request data is rejected by FastAPI/Pydantic validation (normally HTTP `422`). Duplicate bid IDs and invalid weight totals are also validation errors.

Example request:

```json
{
  "bids": [
    {
      "id": "bid-101",
      "price": 80000,
      "duration": 150,
      "submitted_at": "2026-01-01T10:00:00Z"
    },
    {
      "id": "bid-102",
      "price": 100000,
      "duration": 120,
      "submitted_at": "2026-01-01T11:00:00Z"
    }
  ],
  "weights": {
    "price": 60,
    "duration": 40
  },
  "top_n": 5
}
```

## 5. WSM calculation

Both evaluation criteria are cost criteria: a lower price is better and a shorter execution duration is better.

For bid (i), the implementation calculates relative normalised values:

```text
normalised_price(i)    = minimum_price / price(i)
normalised_duration(i) = minimum_duration / duration(i)
```

Each normalised value is in the interval `(0, 1]` when the input criterion values are strictly positive. The best value for a criterion receives 1.

The final weighted score is:

```text
score(i) = (price_weight / 100)    * normalised_price(i)
         + (duration_weight / 100) * normalised_duration(i)
```

The two weights must sum to 100, so their fractional forms sum to 1. A higher final score represents a better-ranked bid.

### Ordering and tie-breaking

The implementation sorts bids by:
1. Higher WSM score first.
2. If the score difference is within the configured epsilon (`1e-9`), lower total price first.
3. If the prices are also equal, earlier submission time first.

Only the first `top_n` rows are returned. The Node.js lifecycle currently requests the configured shortlist size, which is set to 5 in `server/src/config/env.js`.

## 6. Response contract

The response contains:

| Field | Meaning |
|---|---|
| `engine` | Fixed value `wsm` for this Python service. |
| `total_bids` | Number of bids supplied in the request, before shortlist truncation. |
| `results` | Ranked result rows, limited to `top_n`. |

Each result row contains:
- `id`: bid identifier.
- `rank`: one-based rank, with 1 as the best result.
- `score`: final weighted score.
- `normalized_price`: normalised price criterion.
- `normalized_duration`: normalised duration criterion.
- `price`: original price.
- `duration`: original duration in days.
- `submitted_at`: submission timestamp in ISO format.

The Python response uses snake_case field names. The Node.js remote engine maps the normalised fields and timestamp into its internal camelCase result shape.

## 7. Node.js integration and fallback

The Node.js integration uses a strategy-based pair of engines:

- `RemoteWsmEngine` sends a POST request to `/v1/evaluate`, including the `X-Internal-Key` header.
- `FallbackEngine` calls the in-process JavaScript implementation in `server/src/services/evaluation/wsm.js`.

The remote engine sends each bid's ID, price, duration, and ISO-formatted submission time, along with the tender's price and duration weights and the requested shortlist size.

The evaluator first tries the remote Python engine. If that call fails for any reason, including a timeout, it logs a warning and invokes the JavaScript fallback. The returned evaluation identifies the engine that actually produced the results. When fallback is used, a `fallbackReason` value is also returned, truncated to 200 characters.

The JavaScript fallback implements the same WSM normalisation, weighting, ordering, and tie-breaking rules. This allows tender evaluation to continue when the separate Python service is unavailable.

## 8. Role in the tender lifecycle

When a tender reaches its deadline, `lifecycle.service.js` counts its active bids (bids where `isWithdrawn: false`).

- If there are no active bids, the tender moves to `closed_no_bids`; scoring is not invoked.
- If active bids exist, the tender moves to `evaluating` and its price/duration weights are frozen.
- The lifecycle service loads the active bids and calls the evaluator with the frozen weights (or the tender weights if no frozen values are present) and the configured shortlist size.
- The resulting shortlist rows are stored as `EvaluationResult` records, including rank, score, normalised values, bid values, weights, the engine name, and evaluation time.
- The tender is then moved to `shortlist_ready`, and the owner is notified.

The lifecycle service also retries tenders that remain in the `evaluating` state beyond its stuck-evaluation threshold. Evaluation records are deleted before reinsertion during this recovery path, making the evaluation write idempotent for a rerun.

The shortlist retrieval and final award are handled by the Node.js backend, not by the Python scoring service.

## 9. Configuration

The Node.js backend reads the following scoring settings in `server/src/config/env.js`:

| Setting | Environment variable | Default in current source |
|---|---|---|
| Service base URL | `SCORING_SERVICE_URL` | `http://127.0.0.1:8001` |
| Request timeout | `SCORING_TIMEOUT_MS` | `3000` milliseconds |
| Shared internal key | `SCORING_API_KEY` | A development fallback is defined in source; configure an explicit matching value for both services. |
| Shortlist size | Not environment-configured in this object | `5` |

The Python service reads `SCORING_API_KEY` to validate `X-Internal-Key`. The Node.js backend uses the same environment variable when constructing the remote engine. The configured key must therefore match on both processes. Do not treat the source-code development fallback as a production secret.

## 10. Running the service

From the `aqarcom-backend/scoring-service` directory, install the pinned dependencies and start the application:

```bash
python -m pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8001
```

For a local development run, the backend's default scoring URL points to `http://127.0.0.1:8001`. When running the services in separate containers, configure the backend URL to the scoring service's reachable container/network address rather than assuming that `127.0.0.1` refers to another container.

The supplied Dockerfile builds the scoring service image and starts Uvicorn on port 8001.

## 11. Existing tests and documentation boundary

The repository contains `scoring-service/tests/test_wsm.py`. The current test file covers a worked WSM example, top-five truncation, tie-breaking, endpoint authentication and response behavior, and rejection of weights that do not sum to 100.

This reference documents the implementation present in the repository. It does not claim that these Python tests were executed as part of this documentation change. No test files, application code, configuration files, dependencies, Android files, or database files are changed by this documentation addition.
