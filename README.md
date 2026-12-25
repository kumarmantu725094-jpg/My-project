# Elite Examination

A responsive practice-test frontend for SSC CGL and UPSC CDS preparation. The browser handles PDF text extraction and scanned-page OCR. Demo quiz attempts and non-demo test history are kept in the current browser's local storage.

## Run locally

Serve this directory over HTTP (PDF.js workers, browser storage, and API requests need an HTTP origin):

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. The demo quiz works without a backend. The AI generation button becomes available when the backend health endpoint reports availability.

## Backend contract

The frontend expects same-origin endpoints:

- `GET /api/health` returns JSON such as `{"available":true}`.
- `POST /api/generate` accepts the selected test configuration and an array of `{ "name", "text" }` study materials. It returns `{"questions":[...]}`.

Each generated question must contain `prompt`, an `options` array (2–6 strings or `{ "id", "text" }` objects), and `answerId` (or `correctAnswer`) matching an option ID. Optional fields are `topic`, `type`, `difficulty`, `explanation`, and `sourceReference`. The frontend checks question count, option validity, and answer-key consistency before a test starts. No AI provider or API key is bundled in this repository; configure the backend separately and never expose provider credentials in browser code.

PDF.js, Tesseract.js, Chart.js, and the page font are loaded from public CDNs. An internet connection is needed for those libraries; local demo questions remain available if AI is not configured.
