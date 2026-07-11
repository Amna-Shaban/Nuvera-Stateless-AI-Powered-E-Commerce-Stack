"""
NUVERA AI service
------------------
A small FastAPI microservice that provides the "AI fundamentals" behind the
storefront:

1. Content-based recommendations — builds a TF-IDF vector space over each
   product's name, description, category and tags, then ranks the catalog by
   cosine similarity to whatever the shopper has viewed / put in their cart.

2. Smart search — embeds the shopper's free-text query into the same TF-IDF
   space and returns products ranked by relevance instead of exact keyword
   matching, so "cozy winter outerwear" can surface a wool coat even without
   the word "coat" in the query.

Run with:  uvicorn main:app --reload --port 8000
"""

from __future__ import annotations

from collections import Counter
from math import log, sqrt
from typing import List

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="NUVERA AI Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Data models
# ---------------------------------------------------------------------------

class Product(BaseModel):
    id: str
    name: str
    category: str
    price: float
    tags: List[str] = []
    description: str = ""
    image: str = ""
    rating: float = 0.0


class CartLine(BaseModel):
    productId: str
    qty: int = 1


class RecommendationRequest(BaseModel):
    products: List[Product]
    viewed_ids: List[str] = []
    cart: List[CartLine] = []
    top_k: int = 6


class SearchRequest(BaseModel):
    products: List[Product]
    query: str
    top_k: int = 12


# ---------------------------------------------------------------------------
# Lightweight TF-IDF + cosine similarity (no external ML deps required,
# so the service runs anywhere with just fastapi/uvicorn installed).
# Swap this for scikit-learn's TfidfVectorizer directly if you'd rather use
# the vectorized version — the math is identical.
# ---------------------------------------------------------------------------

def tokenize(text: str) -> List[str]:
    return [t for t in "".join(c.lower() if c.isalnum() else " " for c in text).split() if len(t) > 1]


def product_document(p: Product) -> List[str]:
    text = " ".join([p.name, p.description, p.category, " ".join(p.tags)])
    return tokenize(text)


class TfidfIndex:
    """Minimal TF-IDF index built once over the current product catalog."""

    def __init__(self, docs: List[List[str]]):
        self.docs = docs
        self.n_docs = len(docs)
        self.df = Counter()
        for doc in docs:
            for term in set(doc):
                self.df[term] += 1
        self.idf = {
            term: log((1 + self.n_docs) / (1 + df)) + 1 for term, df in self.df.items()
        }
        self.doc_vectors = [self._vectorize(doc) for doc in docs]

    def _vectorize(self, tokens: List[str]) -> dict:
        tf = Counter(tokens)
        vec = {term: count * self.idf.get(term, 0.0) for term, count in tf.items()}
        norm = sqrt(sum(v * v for v in vec.values())) or 1.0
        return {term: v / norm for term, v in vec.items()}

    def vectorize_query(self, tokens: List[str]) -> dict:
        tf = Counter(tokens)
        vec = {term: count * self.idf.get(term, 0.0) for term, count in tf.items()}
        norm = sqrt(sum(v * v for v in vec.values())) or 1.0
        return {term: v / norm for term, v in vec.items()}

    @staticmethod
    def cosine(a: dict, b: dict) -> float:
        shared = set(a.keys()) & set(b.keys())
        return sum(a[t] * b[t] for t in shared)

    def similarity_to_doc(self, doc_index: int, query_vec: dict) -> float:
        return self.cosine(self.doc_vectors[doc_index], query_vec)


def build_profile_vector(index: TfidfIndex, product_indices: List[int]) -> dict:
    """Average the TF-IDF vectors of a shopper's viewed/cart items into one
    'taste profile' vector — the same idea a real recommender uses to
    represent a user in item-space."""
    if not product_indices:
        return {}
    combined: Counter = Counter()
    for i in product_indices:
        for term, weight in index.doc_vectors[i].items():
            combined[term] += weight
    n = len(product_indices)
    return {term: weight / n for term, weight in combined.items()}


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/health")
def health():
    return {"status": "ok", "service": "nuvera-ai-service"}


@app.post("/recommendations")
def recommendations(req: RecommendationRequest):
    products = req.products
    docs = [product_document(p) for p in products]
    index = TfidfIndex(docs)
    id_to_pos = {p.id: i for i, p in enumerate(products)}

    interacted_ids = list({*req.viewed_ids, *[c.productId for c in req.cart]})
    interacted_positions = [id_to_pos[i] for i in interacted_ids if i in id_to_pos]

    if not interacted_positions:
        # Cold start: no signal yet, fall back to a rating x popularity blend.
        ranked = sorted(products, key=lambda p: p.rating, reverse=True)[: req.top_k]
        return {
            "strategy": "cold_start_top_rated",
            "recommendations": [
                {"product": p.dict(), "reason": "Highly rated across NUVERA shoppers"}
                for p in ranked
            ],
        }

    profile = build_profile_vector(index, interacted_positions)
    scores = []
    for i, p in enumerate(products):
        if i in interacted_positions:
            continue
        score = index.similarity_to_doc(i, profile)
        scores.append((score, i, p))

    scores.sort(key=lambda x: x[0], reverse=True)
    top = scores[: req.top_k]

    # explain *why* — surface the shared tag/category that drove the score
    interacted_products = [products[i] for i in interacted_positions]
    results = []
    for score, i, p in top:
        shared_tags = set(p.tags) & set(t for ip in interacted_products for t in ip.tags)
        same_category = [ip.name for ip in interacted_products if ip.category == p.category]
        if shared_tags:
            reason = f"Because you liked {', '.join(sorted(shared_tags))}"
        elif same_category:
            reason = f"Because you viewed {same_category[0]}"
        else:
            reason = "Matches your recent browsing"
        results.append({"product": p.dict(), "score": round(score, 4), "reason": reason})

    return {"strategy": "content_based_tfidf", "recommendations": results}


@app.post("/smart-search")
def smart_search(req: SearchRequest):
    products = req.products
    docs = [product_document(p) for p in products]
    index = TfidfIndex(docs)
    query_vec = index.vectorize_query(tokenize(req.query))

    scored = []
    for i, p in enumerate(products):
        score = index.similarity_to_doc(i, query_vec)
        if score > 0:
            scored.append((score, p))

    # graceful fallback to substring matching if TF-IDF finds nothing
    # (e.g. a single very rare word with no idf signal)
    if not scored:
        needle = req.query.lower()
        scored = [
            (1.0, p)
            for p in products
            if needle in p.name.lower()
            or needle in p.description.lower()
            or any(needle in t.lower() for t in p.tags)
        ]

    scored.sort(key=lambda x: x[0], reverse=True)
    top = scored[: req.top_k]
    return {
        "query": req.query,
        "results": [{"product": p.dict(), "score": round(s, 4)} for s, p in top],
    }
