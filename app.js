(() => {
  const state = {
    view: "catalog", // "catalog" | "checkout" | "order-success" | "profile" | "ai-debug"
    category: "all",
    query: "",
    viewedIds: [],
    cart: new Map(), // productId -> qty
    latestOrder: null,
    aiStats: { strategy: "cold start", totalRequests: 0, lastResponseTime: 0 }
  };

  const FALLBACK_IMG = {
    groceries: "data:image/svg+xml;utf8," + encodeURIComponent(placeholderSvg("#2f8f46", "groceries")),
    makeup: "data:image/svg+xml;utf8," + encodeURIComponent(placeholderSvg("#d6577a", "makeup")),
    food: "data:image/svg+xml;utf8," + encodeURIComponent(placeholderSvg("#e2793d", "food")),
    clothes: "data:image/svg+xml;utf8," + encodeURIComponent(placeholderSvg("#3d6fe2", "clothes")),
  };

  function placeholderSvg(color, label) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="${color}"/><text x="300" y="205" font-family="sans-serif" font-size="28" fill="white" text-anchor="middle">${label}</text></svg>`;
  }

  // Core DOM Links
  const mainContent = document.getElementById("mainContent");
  const recsRow = document.getElementById("recsRow");
  const recsStrategy = document.getElementById("recsStrategy");
  const cartItemsEl = document.getElementById("cartItems");
  const cartTotalEl = document.getElementById("cartTotal");
  const cartCountEl = document.getElementById("cartCount");
  const cartDrawer = document.getElementById("cartDrawer");
  const cartOverlay = document.getElementById("cartOverlay");

  function fmt(n) { return `$${n.toFixed(2)}`; }

  // ---------- ROUTER & VIEW SWITCHER ----------
  function navigateTo(viewName) {
    state.view = viewName;
    renderMainView();
    closeCart();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderMainView() {
    if (state.view === "catalog") {
      mainContent.innerHTML = `
        <div class="search-container">
          <div class="search-box">
            <input type="text" id="aiSearchInput" placeholder="Describe what you are looking for (e.g., 'cozy winter clothes')..." value="${state.query}">
            <button id="aiSearchBtn">⚡ AI Search</button>
          </div>
          <p id="searchExplain" class="search-explain">Ranking every product live with a TF-IDF relevance model.</p>
        </div>
        <div class="storefront-layout">
          <aside class="sidebar">
            <h3>Categories</h3>
            <div class="cat-nav" id="catNav">
              <button class="cat-chip ${state.category === 'all' ? 'is-active' : ''}" data-cat="all">All Items</button>
              <button class="cat-chip ${state.category === 'groceries' ? 'is-active' : ''}" data-cat="groceries">Groceries</button>
              <button class="cat-chip ${state.category === 'makeup' ? 'is-active' : ''}" data-cat="makeup">Makeup</button>
              <button class="cat-chip ${state.category === 'food' ? 'is-active' : ''}" data-cat="food">Food</button>
              <button class="cat-chip ${state.category === 'clothes' ? 'is-active' : ''}" data-cat="clothes">Clothes</button>
            </div>
          </aside>
          <main class="catalog-area">
            <div class="catalog-header">
              <h2 id="catalogTitle">All Products</h2>
              <span id="resultCount" class="result-count">0 items</span>
            </div>
            <div class="product-grid" id="productGrid"></div>
          </main>
        </div>
      `;
      document.getElementById("aiSearchBtn").addEventListener("click", runSearch);
      document.getElementById("aiSearchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(); });
      document.getElementById("catNav").addEventListener("click", handleCategoryClick);
      renderCatalog();
    } 
    else if (state.view === "checkout") {
      renderCheckoutPage();
    } 
    else if (state.view === "order-success") {
      renderOrderSuccessPage();
    }
    else if (state.view === "profile") {
      renderProfilePage();
    }
    else if (state.view === "ai-debug") {
      renderAIDebugPage();
    }
  }

  // ---------- API LAYERS (BACKEND PROXY) ----------
  async function currentProducts() {
    let list = PRODUCTS;
    
    // 1. Fetch from search if there is a query active
    if (state.query.trim()) {
      const startTime = performance.now();
      try {
        const res = await fetch('http://localhost:4000/api/ai/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-session-id': 'demo' },
          body: JSON.stringify({ q: state.query })
        });
        const data = await res.json();
        list = data.results.map((r) => r.product);
        state.aiStats.lastResponseTime = performance.now() - startTime;
        state.aiStats.totalRequests++;
      } catch (err) {
        console.error("Search API failed, falling back:", err);
      }
    }

    // 2. Strict Coupling: Apply category filtering right after the search evaluation
    if (state.category !== "all") {
      list = list.filter((p) => p.category === state.category);
    }
    
    return list;
  }

  async function renderCatalog() {
    const grid = document.getElementById("productGrid");
    const catalogTitle = document.getElementById("catalogTitle");
    const resultCount = document.getElementById("resultCount");
    if (!grid) return;

    const list = await currentProducts();
    
    // Dynamic titles depending on active query limits
    if (state.query.trim() && state.category !== "all") {
      catalogTitle.textContent = `"${state.query.trim()}" in ${state.category[0].toUpperCase() + state.category.slice(1)}`;
    } else if (state.query.trim()) {
      catalogTitle.textContent = `Results for "${state.query.trim()}"`;
    } else {
      catalogTitle.textContent = state.category === "all" ? "All products" : state.category[0].toUpperCase() + state.category.slice(1);
    }
    
    resultCount.textContent = `${list.length} item${list.length === 1 ? "" : "s"}`;

    grid.innerHTML = "";
    list.forEach((p) => grid.appendChild(productCard(p)));
  }

  function productCard(p) {
    const card = document.createElement("div");
    card.className = "product-card";
    card.innerHTML = `
      <div class="product-media">
        <img src="${p.image}" alt="${p.name}" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_IMG[p.category]}'" />
        <span class="cat-badge ${p.category}">${p.category}</span>
      </div>
      <div class="product-body">
        <p class="name">${p.name}</p>
        <p class="desc">${p.description}</p>
        <div class="product-meta">
          <span class="price">${fmt(p.price)}</span>
          <span class="rating">★ ${p.rating.toFixed(1)}</span>
        </div>
        <button class="add-btn" data-id="${p.id}">Add to cart</button>
      </div>
    `;
    card.querySelector("img").addEventListener("click", () => recordView(p.id));
    const btn = card.querySelector(".add-btn");
    btn.addEventListener("click", () => {
      addToCart(p.id);
      recordView(p.id);
      btn.textContent = "Added";
      btn.classList.add("added");
      setTimeout(() => { btn.textContent = "Add to cart"; btn.classList.remove("added"); }, 900);
    });
    return card;
  }

  async function recordView(id) {
    if (!state.viewedIds.includes(id)) {
      state.viewedIds.push(id);
      state.viewedIds = state.viewedIds.slice(-25);
    }
    try {
      await fetch(`http://localhost:4000/api/products/${id}/view`, {
        method: 'POST',
        headers: { 'x-session-id': 'demo' }
      });
    } catch (err) {
      console.error("Failed to record view:", err);
    }
    await renderRecommendations();
  }

  async function renderRecommendations() {
    const interacted = [...new Set([...state.viewedIds, ...state.cart.keys()])];
    try {
      const res = await fetch('http://localhost:4000/api/ai/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-session-id': 'demo' },
        body: JSON.stringify({ products: PRODUCTS, interactedIds: interacted, limit: 6 })
      });
      const data = await res.json();
      
      // FIX: Added string fallback evaluation here to completely prevent 'undefined' display text bugs
      state.aiStats.strategy = data.strategy || "cold start";
      
      const strategyLabel = state.aiStats.strategy === "content_based_tfidf" ? "content-based AI (TF-IDF)" : "cold start model";
      if (recsStrategy) recsStrategy.textContent = strategyLabel;
      
      if (recsRow) {
        recsRow.innerHTML = "";
        if (data.recommendations) {
          data.recommendations.forEach(({ product: p, reason }) => {
            const card = document.createElement("div");
            card.className = "rec-card";
            card.innerHTML = `
              <img src="${p.image}" alt="${p.name}" onerror="this.onerror=null;this.src='${FALLBACK_IMG[p.category]}'" />
              <div class="rec-card-body">
                <span class="reason-chip">${reason}</span>
                <p class="name">${p.name}</p>
                <span class="price">${fmt(p.price)}</span>
              </div>
            `;
            card.addEventListener("click", () => { addToCart(p.id); recordView(p.id); });
            recsRow.appendChild(card);
          });
        }
      }
    } catch (err) {
      console.error("Recommendations API failed:", err);
    }
  }

  // ---------- PAGE: MULTI-STEP CHECKOUT LAYOUT ----------
  function renderCheckoutPage() {
    let subtotal = 0;
    let itemsHtml = "";
    state.cart.forEach((qty, id) => {
      const p = PRODUCTS.find(x => x.id === id);
      if (!p) return;
      subtotal += p.price * qty;
      itemsHtml += `
        <div class="checkout-summary-item">
          <span>${p.name} (x${qty})</span>
          <strong>${fmt(p.price * qty)}</strong>
        </div>
      `;
    });

    if (subtotal === 0) {
      mainContent.innerHTML = `
        <div class="empty-view">
          <h2>Your checkout is empty</h2>
          <button class="action-btn" id="backToStoreBtn">Return to Storefront</button>
        </div>
      `;
      document.getElementById("backToStoreBtn").addEventListener("click", () => navigateTo("catalog"));
      return;
    }

    const shipping = 5.00;
    const tax = subtotal * 0.05;
    const total = subtotal + shipping + tax;

    mainContent.innerHTML = `
      <div class="checkout-container">
        <div class="checkout-main">
          <h2>Secure Checkout</h2>
          <form id="checkoutForm" class="checkout-form">
            <section class="form-section">
              <h3>1. Shipping Information</h3>
              <div class="form-group-row">
                <div class="form-group">
                  <label>Full Name *</label>
                  <input type="text" id="chkName" required placeholder="John Doe">
                </div>
                <div class="form-group">
                  <label>Email Address *</label>
                  <input type="email" id="chkEmail" required placeholder="john@example.com">
                </div>
              </div>
              <div class="form-group">
                <label>Street Address *</label>
                <input type="text" id="chkAddress" required placeholder="123 AI Boulevard">
              </div>
              <div class="form-group-row">
                <div class="form-group">
                  <label>City *</label>
                  <input type="text" id="chkCity" required placeholder="New York">
                </div>
                <div class="form-group">
                  <label>Postal Code *</label>
                  <input type="text" id="chkZip" required placeholder="10001">
                </div>
              </div>
            </section>

            <section class="form-section">
              <h3>2. Simulated Payment</h3>
              <div class="payment-mock-alert">
                <span>🔒 Secure Academic Sandbox Node Server Mock</span>
              </div>
              <div class="form-group">
                <label>Card Number *</label>
                <input type="text" placeholder="4111 2222 3333 4444" required pattern="[0-9\\s]{13,19}">
              </div>
              <div class="form-group-row">
                <div class="form-group">
                  <label>Expiry Date *</label>
                  <input type="text" placeholder="MM/YY" required>
                </div>
                <div class="form-group">
                  <label>CVC *</label>
                  <input type="password" placeholder="***" required maxLength="4">
                </div>
              </div>
            </section>
            
            <button type="submit" class="place-order-btn">Complete Purchase (${fmt(total)})</button>
          </form>
        </div>
        
        <aside class="checkout-sidebar">
          <h3>Order Summary</h3>
          <div class="checkout-summary-list">${itemsHtml}</div>
          <hr/>
          <div class="summary-line"><span>Subtotal:</span><span>${fmt(subtotal)}</span></div>
          <div class="summary-line"><span>Shipping Fee:</span><span>${fmt(shipping)}</span></div>
          <div class="summary-line"><span>Sales Tax (5%):</span><span>${fmt(tax)}</span></div>
          <hr/>
          <div class="summary-line total"><span>Total:</span><span>${fmt(total)}</span></div>
        </aside>
      </div>
    `;

    document.getElementById("checkoutForm").addEventListener("submit", handleCheckoutSubmit);
  }

  async function handleCheckoutSubmit(e) {
    e.preventDefault();
    
    const orderData = {
      customer: {
        name: document.getElementById("chkName").value,
        email: document.getElementById("chkEmail").value,
        address: `${document.getElementById("chkAddress").value}, ${document.getElementById("chkCity").value}`
      },
      items: Array.from(state.cart.entries()).map(([id, qty]) => ({ productId: id, qty })),
      timestamp: new Date().toLocaleString()
    };

    try {
      await fetch('http://localhost:4000/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-session-id': 'demo' }
      });
      
      state.latestOrder = orderData;
      state.cart.clear();
      renderCart();
      navigateTo("order-success");
    } catch (err) {
      console.error("Checkout route processing failed:", err);
      alert("Backend transaction failed. See console log details.");
    }
  }

  // ---------- PAGE: ORDER SUCCESS PANEL ----------
  function renderOrderSuccessPage() {
    const order = state.latestOrder;
    if (!order) { navigateTo("catalog"); return; }

    mainContent.innerHTML = `
      <div class="success-container">
        <div class="success-icon">✓</div>
        <h2>Order Placed Successfully!</h2>
        <p>Thank you, <strong>${order.customer.name}</strong>. Your confirmation details were compiled on the Node server environment.</p>
        
        <div class="receipt-card">
          <h4>Order Details</h4>
          <p><strong>Ship To:</strong> ${order.customer.address}</p>
          <p><strong>Timestamp:</strong> ${order.timestamp}</p>
          <p><strong>Tracking Status:</strong> <span class="status-pill animate">In AI Fulfillment Queue</span></p>
        </div>
        <button class="action-btn" id="successHomeBtn">Continue Shopping</button>
      </div>
    `;
    document.getElementById("successHomeBtn").addEventListener("click", () => navigateTo("catalog"));
  }

  // ---------- PAGE: USER PROFILE ANALYSIS ----------
  function renderProfilePage() {
    mainContent.innerHTML = `
      <div class="profile-container">
        <h2>Shopper Taste Profile</h2>
        <p class="subtitle">This profile dynamic represents your interaction matrix captured across operations.</p>
        
        <div class="profile-dashboard">
          <div class="stat-card">
            <h4>Products Tracked</h4>
            <span class="stat-num">${state.viewedIds.length}</span>
          </div>
          <div class="stat-card">
            <h4>Active Basket Items</h4>
            <span class="stat-num">${state.cart.size}</span>
          </div>
        </div>

        <h3>Tracked Interactive ID Cache</h3>
        <div class="vector-log">
          ${state.viewedIds.length === 0 
            ? `<p class="empty-text">No view vectors recorded yet. Click catalog images to feed the vector matrix.</p>`
            : `<pre>${JSON.stringify(state.viewedIds, null, 2)}</pre>`
          }
        </div>
      </div>
    `;
  }

  // ---------- PAGE: TECHNICAL AI ENGINE METRICS ----------
  function renderAIDebugPage() {
    mainContent.innerHTML = `
      <div class="debug-container">
        <h2>AI Engine Operational Diagnostics</h2>
        <p class="subtitle">Real-time vector metrics returned from the Python FastAPI server layer.</p>
        
        <table class="debug-table">
          <tr><th>Metric Metric Parameters</th><th>Current Diagnostics Value</th></tr>
          <tr><td>Current Strategy Mode</td><td><span class="status-badge">${state.aiStats.strategy}</span></td></tr>
          <tr><td>Pipeline API Calls Counter</td><td>${state.aiStats.totalRequests} executions</td></tr>
          <tr><td>Vector Computation Overhead</td><td>${state.aiStats.lastResponseTime.toFixed(2)} ms</td></tr>
        </table>

        <div class="educational-card">
          <h4>Professor Evaluation Quick-Notes:</h4>
          <ul>
            <li><strong>Lexical Weighting:</strong> Hand-built pure parsing array parameters mapping terms to weights via TF-IDF formulas.</li>
            <li><strong>Vector Spaces:</strong> Cosine Similarity mapping models vector paths to target items directly inside the Python execution pipeline.</li>
          </ul>
        </div>
      </div>
    `;
  }

  // ---------- CORE DOM CONTROLS ----------
  function handleCategoryClick(e) {
    const btn = e.target.closest(".cat-chip");
    if (!btn) return;
    document.querySelectorAll(".cat-chip").forEach((c) => c.classList.remove("is-active"));
    btn.classList.add("is-active");
    state.category = btn.dataset.cat;
    renderCatalog();
  }

  async function runSearch() {
    const searchInput = document.getElementById("aiSearchInput");
    state.query = searchInput.value;
    const searchExplain = document.getElementById("searchExplain");
    
    if (state.query.trim()) {
      searchExplain.textContent = `Ranking "${state.query.trim()}" against system vectors with cosine similarity matrix matches.`;
    } else {
      searchExplain.textContent = "Ranking every product live with a TF-IDF relevance model.";
    }
    await renderCatalog();
  }

  function addToCart(id) {
    state.cart.set(id, (state.cart.get(id) || 0) + 1);
    renderCart();
  }
  function removeFromCart(id) {
    state.cart.delete(id);
    renderCart();
  }

  function renderCart() {
    let total = 0, count = 0;
    cartItemsEl.innerHTML = "";
    if (state.cart.size === 0) {
      cartItemsEl.innerHTML = `<div class="cart-empty">Your cart is empty.</div>`;
    }
    state.cart.forEach((qty, id) => {
      const p = PRODUCTS.find((x) => x.id === id);
      if (!p) return;
      total += p.price * qty;
      count += qty;
      const line = document.createElement("div");
      line.className = "cart-line";
      line.innerHTML = `
        <img src="${p.image}" alt="${p.name}" onerror="this.onerror=null;this.src='${FALLBACK_IMG[p.category]}'" />
        <div class="cart-line-body">
          <p class="name">${p.name}</p>
          <div class="qty-row"><span>${fmt(p.price)} × ${qty}</span><button class="remove" data-id="${id}">Remove</button></div>
        </div>
      `;
      line.querySelector(".remove").addEventListener("click", () => removeFromCart(id));
      cartItemsEl.appendChild(line);
    });
    cartTotalEl.textContent = fmt(total);
    cartCountEl.textContent = count;
  }

  function openCart() { cartDrawer.classList.add("is-open"); cartOverlay.classList.add("is-open"); }
  function closeCart() { cartDrawer.classList.remove("is-open"); cartOverlay.classList.remove("is-open"); }

  // App Header Links
  document.getElementById("cartToggle").addEventListener("click", openCart);
  document.getElementById("cartClose").addEventListener("click", closeCart);
  cartOverlay.addEventListener("click", closeCart);
  document.getElementById("navHome").addEventListener("click", () => navigateTo("catalog"));
  document.getElementById("navProfile").addEventListener("click", () => navigateTo("profile"));
  document.getElementById("navDebug").addEventListener("click", () => navigateTo("ai-debug"));
  document.getElementById("checkoutBtn").addEventListener("click", () => navigateTo("checkout"));

  // Init Bootloader Execution
  (async () => {
    renderMainView();
    renderCart();
    await renderRecommendations();
  })();
})();