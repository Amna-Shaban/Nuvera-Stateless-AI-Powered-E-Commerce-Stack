// Client-side mirror of ai-service/main.py's TF-IDF engine.
// In production, replace calls to NuveraAI.* with fetch() calls to
// POST /api/ai/recommendations and POST /api/ai/search on the real backend,
// which itself forwards to the Python FastAPI service. Kept here so this
// storefront runs fully standalone with no server required.

const NuveraAI = (() => {
  function tokenize(text) {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((t) => t.length > 1);
  }

  function productDoc(p) {
    return tokenize([p.name, p.description, p.category, p.tags.join(" ")].join(" "));
  }

  class TfidfIndex {
    constructor(products) {
      this.products = products;
      this.docs = products.map(productDoc);
      this.df = new Map();
      this.docs.forEach((doc) => {
        new Set(doc).forEach((term) => this.df.set(term, (this.df.get(term) || 0) + 1));
      });
      const n = this.docs.length;
      this.idf = new Map();
      this.df.forEach((df, term) => this.idf.set(term, Math.log((1 + n) / (1 + df)) + 1));
      this.vectors = this.docs.map((doc) => this.vectorize(doc));
    }

    vectorize(tokens) {
      const tf = new Map();
      tokens.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
      const vec = new Map();
      tf.forEach((count, term) => vec.set(term, count * (this.idf.get(term) || 0)));
      let norm = Math.sqrt([...vec.values()].reduce((s, v) => s + v * v, 0)) || 1;
      vec.forEach((v, term) => vec.set(term, v / norm));
      return vec;
    }

    static cosine(a, b) {
      let sum = 0;
      const [small, big] = a.size < b.size ? [a, b] : [b, a];
      small.forEach((v, term) => {
        if (big.has(term)) sum += v * big.get(term);
      });
      return sum;
    }
  }

  function buildProfile(index, positions) {
    if (positions.length === 0) return new Map();
    const combined = new Map();
    positions.forEach((i) => {
      index.vectors[i].forEach((w, term) => combined.set(term, (combined.get(term) || 0) + w));
    });
    combined.forEach((w, term) => combined.set(term, w / positions.length));
    return combined;
  }

  // interactedIds: recently viewed / in-cart product ids -> ranked recs with reasons
  function recommend(products, interactedIds, topK = 6) {
    const index = new TfidfIndex(products);
    const idToPos = new Map(products.map((p, i) => [p.id, i]));
    const positions = [...new Set(interactedIds)].map((id) => idToPos.get(id)).filter((i) => i !== undefined);

    if (positions.length === 0) {
      return {
        strategy: "cold_start_top_rated",
        recommendations: [...products]
          .sort((a, b) => b.rating - a.rating)
          .slice(0, topK)
          .map((p) => ({ product: p, reason: "Highly rated across NUVERA shoppers" })),
      };
    }

    const profile = buildProfile(index, positions);
    const interactedProducts = positions.map((i) => products[i]);
    const scored = products
      .map((p, i) => ({ p, i, score: positions.includes(i) ? -1 : TfidfIndex.cosine(index.vectors[i], profile) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return {
      strategy: "content_based_tfidf",
      recommendations: scored.map(({ p, score }) => {
        const sharedTags = p.tags.filter((t) => interactedProducts.some((ip) => ip.tags.includes(t)));
        const sameCategory = interactedProducts.find((ip) => ip.category === p.category);
        let reason = "Matches your recent browsing";
        if (sharedTags.length) reason = `Because you liked ${sharedTags.slice(0, 2).join(", ")}`;
        else if (sameCategory) reason = `Because you viewed ${sameCategory.name}`;
        return { product: p, score, reason };
      }),
    };
  }

  function smartSearch(products, query, topK = 24) {
    if (!query || !query.trim()) return { query, results: products.map((p) => ({ product: p, score: 1 })) };
    const index = new TfidfIndex(products);
    const queryVec = index.vectorize(tokenize(query));
    let scored = products
      .map((p, i) => ({ p, score: TfidfIndex.cosine(index.vectors[i], queryVec) }))
      .filter((x) => x.score > 0);

    if (scored.length === 0) {
      const needle = query.toLowerCase();
      scored = products
        .filter(
          (p) =>
            p.name.toLowerCase().includes(needle) ||
            p.description.toLowerCase().includes(needle) ||
            p.tags.some((t) => t.toLowerCase().includes(needle))
        )
        .map((p) => ({ p, score: 1 }));
    }

    scored.sort((a, b) => b.score - a.score);
    return { query, results: scored.slice(0, topK).map(({ p, score }) => ({ product: p, score })) };
  }

  return { recommend, smartSearch };
})();
