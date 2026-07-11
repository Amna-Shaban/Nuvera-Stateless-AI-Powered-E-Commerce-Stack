# NUVERA — AI-powered marketplace

One store, four departments — **groceries, makeup, food, and clothes** —
with an AI layer that ranks search results and recommends products based on
what a shopper actually looks at, instead of static "you might also like"
lists.

## Architecture

```
frontend/     Vanilla HTML/CSS/JS storefront (runs standalone, no build step)
backend/      Node.js + Express REST API — products, cart, checkout
ai-service/   Python + FastAPI — TF-IDF recommendations & smart search
```

```
 Browser  ──▶  Express API (Node.js)  ──▶  FastAPI AI service (Python)
   │                │  products, cart,          │  TF-IDF vector space,
   │                │  checkout, sessions        │  cosine similarity,
   └── static files ┘                            └  ranking + "why" reasons
```

The frontend can run two ways:

1. **Standalone demo** (what's open in this chat) — `frontend/products.js`
   and `frontend/ai.js` contain a full client-side copy of the catalog and a
   JavaScript port of the same TF-IDF algorithm used in the Python service,
   so you can open `index.html` directly and everything works with zero
   servers running.
2. **Full stack** — point the frontend at the real API (`fetch('/api/products')`,
   `fetch('/api/ai/recommendations')`, etc.) once the backend and AI service
   are running, so cart/orders persist server-side and the AI ranking runs
   in Python instead of the browser.

## The AI, specifically

`ai-service/main.py` implements two content-based techniques from scratch
(no black-box calls to a hosted LLM required):

- **TF-IDF vectorization** of each product's name, description, category and
  tags, so common words ("the", "with") count for little and distinctive
  words ("sourdough", "matte") count for a lot.
- **Cosine similarity** between a shopper's "taste profile" (the average
  vector of everything they've viewed or added to cart) and every other
  product, to rank recommendations.
- **Smart search** embeds the typed query into the same vector space, so a
  search for "cozy winter outerwear" can surface the wool coat even though
  the word "coat" never appears in the query.
- **Explainability**: every recommendation returns a `reason` string
  ("Because you liked matte, everyday") instead of a bare score, computed
  from the shared tags/category driving the match.
- **Cold start**: shoppers with no history yet see a rating-based fallback
  instead of an empty or random shelf.

This is intentionally dependency-light (pure Python, no scikit-learn
required) so it's easy to read end to end — swap in
`sklearn.feature_extraction.text.TfidfVectorizer` directly if you want the
vectorized version for a much larger catalog.

## Run it locally

### 1. AI service (Python)
```bash
cd ai-service
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 2. Backend (Node.js)
```bash
cd backend
npm install
npm start
# API on http://localhost:4000, proxies AI calls to http://localhost:8000
```

### 3. Frontend
Just open `frontend/index.html` in a browser — it's fully static and works
without either server. To wire it to the real backend instead of the
client-side AI mirror, replace the `NuveraAI.recommend(...)` /
`NuveraAI.smartSearch(...)` calls in `frontend/app.js` with `fetch()` calls
to `POST /api/ai/recommendations` and `POST /api/ai/search`.

## API reference (backend)

| Method | Route | Description |
|---|---|---|
| GET | `/api/products?category=&q=` | List/filter products |
| GET | `/api/products/:id` | Single product |
| POST | `/api/products/:id/view` | Record a view (feeds the AI) |
| GET | `/api/cart` | Current session's cart |
| POST | `/api/cart` | Add `{ productId, qty }` |
| DELETE | `/api/cart/:productId` | Remove a line |
| POST | `/api/checkout` | Place an order |
| POST | `/api/ai/recommendations` | Proxies to the Python service |
| POST | `/api/ai/search` | Proxies to the Python service |

Send an `x-session-id` header to keep a shopper's cart/history separate in
this in-memory demo store — swap `Map()`s in `server.js` for a real database
(Postgres, MongoDB, Redis) for production use.

## Extending this into production

- Swap in-memory `Map()` stores in `server.js` for a real database.
- Add authentication (JWT / OAuth) and real payment processing (Stripe).
- Replace the hand-rolled TF-IDF with `scikit-learn` or a vector database
  (pgvector, Pinecone) plus embeddings from a hosted model for semantic
  (not just lexical) search.
- Serve real product photography and connect a proper CMS/inventory system.
- Containerize each service (Dockerfiles) and put Express + FastAPI behind
  a single reverse proxy (nginx) or API gateway.
