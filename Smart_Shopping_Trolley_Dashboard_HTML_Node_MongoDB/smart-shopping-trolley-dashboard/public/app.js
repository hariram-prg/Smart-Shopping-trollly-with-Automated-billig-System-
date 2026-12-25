"use strict";

const $ = (id) => document.getElementById(id);

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const money = (value) => inrFormatter.format(Number(value || 0));

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  }[ch]));

const VIEW_META = {
  cart: {
    title: "Shopping Dashboard",
    subtitle: "Scan products and monitor live spending in real time.",
  },
  catalog: {
    title: "Product Price Menu",
    subtitle: "Clean store menu showing product names and prices by category.",
  },
  hardware: {
    title: "ESP32 & API Reference",
    subtitle: "Hardware integration details and verified removal workflow.",
  },
};

const state = {
  apiBase: "/api",
  offlineMode: false,
  products: [],
  cartData: null,
  selectedPaymentMethod: "UPI",
  selectedCategory: "All",
  cartFilter: "",
  catalogFilter: "",
  activeSnippet: "json",
  lastHighlightedBarcode: "",
  confirmAction: null,
  sse: null,
  pollTimer: null,
};

const OFFLINE_STORAGE_KEY = "smartcart-offline-v1";
const DEFAULT_DEMO_PRODUCTS = [
  { barcode: "890100000001", name: "Rice Bag", price: 250, category: "Staples", taxRate: 0 },
  { barcode: "890100000002", name: "Milk", price: 30, category: "Dairy", taxRate: 0 },
  { barcode: "890100000003", name: "Bread", price: 40, category: "Bakery", taxRate: 0 },
  { barcode: "890100000004", name: "Soap", price: 55, category: "Personal Care", taxRate: 0 },
  { barcode: "890100000005", name: "Biscuit", price: 20, category: "Snacks", taxRate: 0 },
  { barcode: "890100000006", name: "Cooking Oil", price: 150, category: "Staples", taxRate: 0 },
  { barcode: "890100000007", name: "Whole Wheat Flour (5kg)", price: 240, category: "Staples", taxRate: 0 },
  { barcode: "890100000008", name: "Toor Dal (1kg)", price: 165, category: "Staples", taxRate: 0 },
  { barcode: "890100000009", name: "Paneer (200g)", price: 95, category: "Dairy", taxRate: 5 },
  { barcode: "890100000010", name: "Butter (100g)", price: 58, category: "Dairy", taxRate: 12 },
  { barcode: "890100000011", name: "Greek Yogurt", price: 65, category: "Dairy", taxRate: 5 },
  { barcode: "890100000012", name: "Multigrain Loaf", price: 60, category: "Bakery", taxRate: 0 },
  { barcode: "890100000013", name: "Green Tea (25 bags)", price: 145, category: "Beverages", taxRate: 5 },
  { barcode: "890100000014", name: "Filter Coffee (200g)", price: 190, category: "Beverages", taxRate: 5 },
  { barcode: "890100000015", name: "Cold Brew Can", price: 85, category: "Beverages", taxRate: 12 },
  { barcode: "890100000016", name: "Roasted Almonds (200g)", price: 260, category: "Snacks", taxRate: 12 },
  { barcode: "890100000017", name: "Dark Chocolate Bar", price: 110, category: "Snacks", taxRate: 18 },
  { barcode: "890100000018", name: "Fresh Apples (1kg)", price: 180, category: "Produce", taxRate: 0 },
  { barcode: "890100000019", name: "Shampoo (340ml)", price: 230, category: "Personal Care", taxRate: 18 },
  { barcode: "890100000020", name: "Dishwash Liquid (500ml)", price: 115, category: "Household", taxRate: 18 },
];

/* ---------------- Theme Management ---------------- */

function initTheme() {
  const saved = localStorage.getItem("smartcart-theme") || "light";
  document.documentElement.setAttribute("data-theme", saved);
}

$("themeToggle").addEventListener("click", () => {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("smartcart-theme", next);
});

/* ---------------- Toast & Notice Feedback ---------------- */

function showToast(message, type = "info") {
  const container = $("toastContainer");
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(8px)";
    toast.style.transition = "all 0.2s ease";
    setTimeout(() => toast.remove(), 220);
  }, 3200);
}

function setNotice(message, type = "info") {
  const el = $("notice");
  el.textContent = message;
  el.className = `notice ${type}`;
}

/* ---------------- Offline Demo Store & API Helpers ---------------- */

function loadOfflineStore() {
  try {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.cart && Array.isArray(parsed.products)) {
        return parsed;
      }
    }
  } catch {
    // Ignore corrupt localStorage and reinitialize
  }
  const initial = {
    cart: { cartId: "CART-001", budget: 1000, items: [], pendingRemoval: null },
    products: DEFAULT_DEMO_PRODUCTS.map((p) => ({ ...p })),
    activity: [],
  };
  localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(initial));
  return initial;
}

function saveOfflineStore(store) {
  localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(store));
}

function computeTotals(cart) {
  const subtotal = cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const tax = cart.items.reduce(
    (sum, item) => sum + (item.price * item.quantity * (item.taxRate || 0)) / 100,
    0
  );
  const total = subtotal + tax;
  const itemCount = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  return {
    itemCount,
    subtotal,
    tax,
    total,
    budget: cart.budget,
    remaining: cart.budget - total,
  };
}

function pushOfflineActivity(store, type, message, barcode = "") {
  store.activity.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    message,
    barcode,
    timestamp: new Date().toISOString(),
  });
  if (store.activity.length > 20) store.activity.length = 20;
}

function createApiError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function handleOfflineApi(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const body = options.body ? JSON.parse(options.body) : {};
  const store = loadOfflineStore();
  const cart = store.cart;

  if (path === "/cart" && method === "GET") {
    return { cart, summary: computeTotals(cart), activity: store.activity };
  }

  if (path === "/cart/budget" && method === "PATCH") {
    const budget = Number(body.budget);
    if (!Number.isFinite(budget) || budget < 0) throw createApiError("Enter a valid budget", 400);
    cart.budget = budget;
    pushOfflineActivity(store, "budget", `Budget set to ₹${budget.toFixed(2)}`);
    saveOfflineStore(store);
    return { cart, summary: computeTotals(cart), activity: store.activity };
  }

  if (path === "/cart/remaining-budget" && method === "PATCH") {
    const remaining = Number(body.remaining);
    if (!Number.isFinite(remaining) || remaining < 0) {
      throw createApiError("Enter a valid remaining budget (0 or more)", 400);
    }
    const { total } = computeTotals(cart);
    cart.budget = Number((total + remaining).toFixed(2));
    pushOfflineActivity(
      store,
      "budget",
      `Remaining budget fixed to ₹${remaining.toFixed(2)} (Total ₹${cart.budget.toFixed(2)})`
    );
    saveOfflineStore(store);
    return {
      message: `Remaining budget fixed to ₹${remaining.toFixed(2)}`,
      cart,
      summary: computeTotals(cart),
      activity: store.activity,
    };
  }

  if (path === "/cart/clear" && method === "POST") {
    cart.items = [];
    cart.pendingRemoval = null;
    pushOfflineActivity(store, "clear", "Cleared cart for new session");
    saveOfflineStore(store);
    return { message: "Cart cleared", cart, summary: computeTotals(cart), activity: store.activity };
  }

  if (path === "/scan" && method === "POST") {
    const code = String(body.barcode || "").trim();
    if (!code) throw createApiError("Barcode is required", 400);

    if (cart.pendingRemoval && cart.pendingRemoval.barcode) {
      if (code !== cart.pendingRemoval.barcode) {
        pushOfflineActivity(store, "warning", `Removal scan mismatch (${code})`, code);
        saveOfflineStore(store);
        throw createApiError("Barcode mismatch. Cart unchanged.", 409);
      }
      const index = cart.items.findIndex((item) => item.barcode === code);
      if (index < 0) {
        cart.pendingRemoval = null;
        saveOfflineStore(store);
        throw createApiError("Item no longer in cart", 404);
      }
      const itemName = cart.items[index].name;
      if (cart.items[index].quantity > 1) cart.items[index].quantity -= 1;
      else cart.items.splice(index, 1);
      cart.pendingRemoval = null;
      pushOfflineActivity(store, "remove", `Verified removal of ${itemName}`, code);
      saveOfflineStore(store);
      return {
        message: "Removal verified and cart updated",
        cart,
        summary: computeTotals(cart),
        activity: store.activity,
      };
    }

    const product = store.products.find((p) => p.barcode === code);
    if (!product) {
      pushOfflineActivity(store, "error", `Unknown barcode scanned (${code})`, code);
      saveOfflineStore(store);
      throw createApiError("Product barcode not found", 404);
    }

    const existing = cart.items.find((item) => item.barcode === code);
    if (existing) existing.quantity += 1;
    else {
      cart.items.push({
        barcode: product.barcode,
        name: product.name,
        price: product.price,
        taxRate: product.taxRate || 0,
        quantity: 1,
      });
    }
    pushOfflineActivity(store, "scan", `Added ${product.name} (₹${product.price})`, code);
    saveOfflineStore(store);
    return {
      message: `${product.name} added to cart`,
      cart,
      summary: computeTotals(cart),
      activity: store.activity,
    };
  }

  if (path === "/cart/remove/request" && method === "POST") {
    const code = String(body.barcode || "");
    const target = cart.items.find((item) => item.barcode === code);
    if (!target) throw createApiError("Item not in cart", 404);
    cart.pendingRemoval = { barcode: code, requestedAt: new Date().toISOString() };
    pushOfflineActivity(store, "warning", `Awaiting scan to remove ${target.name}`, code);
    saveOfflineStore(store);
    return {
      message: "Please scan this item's barcode again to confirm removal.",
      cart,
      summary: computeTotals(cart),
      activity: store.activity,
    };
  }

  if (path === "/cart/remove/cancel" && method === "POST") {
    cart.pendingRemoval = null;
    pushOfflineActivity(store, "info", "Cancelled pending removal");
    saveOfflineStore(store);
    return {
      message: "Removal request cancelled.",
      cart,
      summary: computeTotals(cart),
      activity: store.activity,
    };
  }

  if (path === "/products" && method === "GET") {
    return { products: [...store.products].sort((a, b) => a.barcode.localeCompare(b.barcode)) };
  }

  if (path === "/products" && method === "POST") {
    const barcode = String(body.barcode || "").trim();
    const name = String(body.name || "").trim();
    const price = Number(body.price);
    const taxRate = Number(body.taxRate ?? 0);
    const category = String(body.category || "General").trim() || "General";
    if (!barcode || !name) throw createApiError("Barcode and product name are required", 400);
    if (!Number.isFinite(price) || price < 0) throw createApiError("Enter a valid non-negative price", 400);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      throw createApiError("Tax rate must be between 0 and 100", 400);
    }
    const product = { barcode, name, price, taxRate, category };
    const idx = store.products.findIndex((p) => p.barcode === barcode);
    if (idx >= 0) store.products[idx] = product;
    else store.products.push(product);
    pushOfflineActivity(store, "catalog", `Saved product ${product.name}`, barcode);
    saveOfflineStore(store);
    return { message: `${product.name} saved to catalog`, product };
  }

  if (path === "/products/seed" && method === "POST") {
    let added = 0;
    for (const def of DEFAULT_DEMO_PRODUCTS) {
      if (!store.products.some((p) => p.barcode === def.barcode)) {
        store.products.push({ ...def });
        added++;
      }
    }
    pushOfflineActivity(store, "catalog", added ? `Added ${added} catalog items` : "Verified default catalog");
    saveOfflineStore(store);
    return {
      message: added ? `Added ${added} sample catalog items.` : "All sample catalog items are already present.",
      added,
      products: [...store.products].sort((a, b) => a.barcode.localeCompare(b.barcode)),
    };
  }

  if (path.startsWith("/products/") && method === "DELETE") {
    const barcode = decodeURIComponent(path.slice("/products/".length));
    const idx = store.products.findIndex((p) => p.barcode === barcode);
    if (idx < 0) throw createApiError("Product not found", 404);
    const [deleted] = store.products.splice(idx, 1);
    pushOfflineActivity(store, "catalog", `Removed ${deleted.name} from catalog`, barcode);
    saveOfflineStore(store);
    return { message: `${deleted.name} deleted from catalog` };
  }

  if (path === "/payment/create" && method === "POST") {
    throw createApiError(
      "Payment gateway is not configured. Integrate and verify a real provider server-side before accepting payments.",
      501
    );
  }

  throw createApiError(`Unsupported offline endpoint: ${path}`, 404);
}

async function probeHealth(base) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1400);
  try {
    const res = await fetch(`${base}/health`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.status === "ok") return data;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function detectBackend() {
  const candidates = [];
  if (window.location.protocol !== "file:") {
    candidates.push("/api");
  }
  candidates.push("http://localhost:5000/api", "http://127.0.0.1:5000/api");

  const uniqueCandidates = [...new Set(candidates)];
  for (const base of uniqueCandidates) {
    const health = await probeHealth(base);
    if (health) {
      state.apiBase = base;
      state.offlineMode = false;
      return health;
    }
  }

  state.offlineMode = true;
  return null;
}

async function api(path, options = {}) {
  if (state.offlineMode) {
    return handleOfflineApi(path, options);
  }

  let response;
  try {
    response = await fetch(`${state.apiBase}${path}`, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
  } catch {
    // Network failure: re-probe or enter offline demo mode so user actions still work
    const health = await detectBackend();
    if (!health) {
      setConnectionStatus("warn", "Demo mode · Backend offline", "Offline (LocalStorage)");
      $("streamBadge").textContent = "DEMO";
      $("sidebarSyncMeta").textContent = "Local demo storage active";
      return handleOfflineApi(path, options);
    }
    response = await fetch(`${state.apiBase}${path}`, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
  }

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!response.ok) {
    const error = new Error(data.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function setConnectionStatus(mode, label, dbLabel) {
  $("connection").textContent = label;
  const dotClass =
    mode === "ok" ? "status-dot" : mode === "warn" ? "status-dot warn" : "status-dot error";
  $("connectionDot").className = dotClass;
  $("sidebarDot").className = dotClass;
  $("hardwareDbStatus").textContent = dbLabel || label;
}

function updateSyncTimestamp() {
  const now = new Date();
  const formatted = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  $("lastSync").textContent = `Synced ${formatted}`;
}

/* ---------------- Render Cart & Telemetry ---------------- */

function renderActivity(activity = []) {
  $("activityCountPill").textContent = `${activity.length} ${activity.length === 1 ? "event" : "events"}`;

  if (!activity.length) {
    $("activityFeed").innerHTML = `<li class="activity-empty">No events recorded in this server session yet.</li>`;
    $("lastActivityHint").textContent = "Awaiting first scan";
    return;
  }

  $("lastActivityHint").textContent = activity[0].message;

  $("activityFeed").innerHTML = activity
    .slice(0, 6)
    .map((entry) => {
      const time = new Date(entry.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      return `
        <li class="activity-item">
          <div class="activity-main">
            <span class="activity-dot ${escapeHtml(entry.type || "info")}"></span>
            <span class="activity-msg">${escapeHtml(entry.message)}</span>
          </div>
          <span class="activity-time">${escapeHtml(time)}</span>
        </li>
      `;
    })
    .join("");
}

function renderCart(data) {
  state.cartData = data;
  const cart = data.cart;
  const summary = data.summary;
  const items = cart.items || [];
  const pendingBarcode = cart.pendingRemoval?.barcode || "";

  $("cartId").textContent = cart.cartId;
  $("hardwareCartId").textContent = cart.cartId;

  // KPIs
  $("count").textContent = summary.itemCount;
  $("navCartCount").textContent = summary.itemCount;
  $("itemsPill").textContent = `${summary.itemCount} ${summary.itemCount === 1 ? "item" : "items"}`;
  $("skuCount").textContent = `${items.length} ${items.length === 1 ? "distinct product" : "distinct products"}`;

  $("total").textContent = money(summary.total);
  $("taxSub").textContent = `Incl. ${money(summary.tax)} tax`;
  $("remaining").textContent = money(summary.remaining);
  $("subtotal").textContent = money(summary.subtotal);
  $("tax").textContent = money(summary.tax);
  $("summaryTotal").textContent = money(summary.total);
  $("upiPayableAmount").textContent = money(summary.total);
  $("upiModalAmount").textContent = money(summary.total);
  $("upiModalCartId").textContent = cart.cartId;

  const avgValue = summary.itemCount > 0 ? summary.total / summary.itemCount : 0;
  $("avgItem").textContent = money(avgValue);

  $("clearCartBtn").disabled = items.length === 0;

  // Budget controls
  if (document.activeElement !== $("budget")) {
    $("budget").value = cart.budget;
  }
  if (document.activeElement !== $("remainingBudgetInput")) {
    $("remainingBudgetInput").value = Math.max(0, Number(summary.remaining.toFixed(2)));
  }

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.preset) === Number(cart.budget));
  });

  const rawPct = cart.budget > 0 ? (summary.total / cart.budget) * 100 : summary.total > 0 ? 100 : 0;
  const clampedPct = Math.min(100, Math.max(0, rawPct));
  const roundedPct = Math.round(rawPct);

  $("budgetPctPill").textContent = `${roundedPct}%`;
  $("budgetKpiFoot").textContent = `${roundedPct}% of ${money(cart.budget)} used`;
  $("budgetLabels").textContent = `${money(summary.total)} spent · ${money(cart.budget)} budget`;

  const progressEl = $("progress");
  progressEl.style.width = `${clampedPct}%`;
  progressEl.classList.remove("warn", "over");
  $("progressTrack").setAttribute("aria-valuenow", String(Math.round(clampedPct)));

  const badge = $("budgetState");
  if (summary.remaining < 0) {
    progressEl.classList.add("over");
    badge.textContent = "Budget exceeded";
    badge.className = "status-badge danger";
  } else if (rawPct >= 80 && summary.total > 0) {
    progressEl.classList.add("warn");
    badge.textContent = "Near limit";
    badge.className = "status-badge warn";
  } else {
    badge.textContent = "Within budget";
    badge.className = "status-badge ok";
  }

  // Pending removal banner
  if (pendingBarcode) {
    const pendingItem = items.find((item) => item.barcode === pendingBarcode);
    const label = pendingItem ? `${pendingItem.name} (${pendingBarcode})` : pendingBarcode;
    $("removalBannerText").textContent = `Scan ${label} again to confirm removing 1 unit.`;
    $("removalBanner").hidden = false;
  } else {
    $("removalBanner").hidden = true;
  }

  // Filter cart table
  const query = state.cartFilter.trim().toLowerCase();
  const visibleItems = query
    ? items.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.barcode.toLowerCase().includes(query)
      )
    : items;

  if (!items.length) {
    $("rows").innerHTML = `
      <tr>
        <td colspan="6" class="empty-cell">
          <div class="empty-state">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="9" cy="21" r="1"></circle>
              <circle cx="20" cy="21" r="1"></circle>
              <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>
            </svg>
            <strong>Your cart is empty</strong>
            <span>Scan a product barcode or use a quick demo item above to begin.</span>
          </div>
        </td>
      </tr>
    `;
  } else if (!visibleItems.length) {
    $("rows").innerHTML = `
      <tr>
        <td colspan="6" class="empty-cell">
          <div class="empty-state">
            <strong>No matching items</strong>
            <span>No cart items match "${escapeHtml(state.cartFilter)}".</span>
          </div>
        </td>
      </tr>
    `;
  } else {
    $("rows").innerHTML = visibleItems
      .map((item) => {
        const isPending = pendingBarcode === item.barcode;
        const isFlashed = state.lastHighlightedBarcode === item.barcode;
        const rowClass = [isPending ? "pending-row" : "", isFlashed ? "row-flash" : ""]
          .filter(Boolean)
          .join(" ");
        const taxNote = item.taxRate ? `<span class="tax-tag">GST ${item.taxRate}%</span>` : "";

        return `
          <tr class="${rowClass}">
            <td>
              <div class="product-cell">
                <span class="product-name">${escapeHtml(item.name)}</span>
                ${taxNote}
              </div>
            </td>
            <td><span class="barcode-pill">${escapeHtml(item.barcode)}</span></td>
            <td class="num">${money(item.price)}</td>
            <td class="center"><span class="qty-pill">${item.quantity}</span></td>
            <td class="num"><strong>${money(item.price * item.quantity)}</strong></td>
            <td class="right">
              <button
                type="button"
                class="btn btn-danger-outline ${isPending ? "pending" : ""}"
                data-remove="${escapeHtml(item.barcode)}"
              >
                ${isPending ? "Awaiting scan" : "Remove"}
              </button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  state.lastHighlightedBarcode = "";
  if (Array.isArray(data.activity)) {
    renderActivity(data.activity);
  }
  updateSyncTimestamp();
}

/* ---------------- Render Product Catalog ---------------- */

function renderCatalog() {
  const products = state.products;
  $("navCatalogCount").textContent = products.length;
  $("catalogCountPill").textContent = `${products.length} ${products.length === 1 ? "item" : "items"}`;

  if (!products.length) {
    $("quickScanWrap").hidden = true;
    $("categoryPills").innerHTML = "";
    $("catalogGrid").innerHTML = `
      <div class="empty-state">
        <strong>No products in catalog</strong>
        <span>Click "+ Add Product" to create your first SKU.</span>
      </div>
    `;
    return;
  }

  $("quickScanWrap").hidden = false;
  $("quickChips").innerHTML = products
    .slice(0, 6)
    .map(
      (p) => `
      <button type="button" class="quick-chip" data-quick-scan="${escapeHtml(p.barcode)}">
        + ${escapeHtml(p.name)} (${money(p.price)})
      </button>
    `
    )
    .join("");

  const categories = ["All", ...new Set(products.map((p) => p.category || "General"))];
  if (!categories.includes(state.selectedCategory)) {
    state.selectedCategory = "All";
  }

  $("categoryPills").innerHTML = categories
    .map(
      (cat) => `
      <button
        type="button"
        class="chip-btn ${state.selectedCategory === cat ? "active" : ""}"
        data-category="${escapeHtml(cat)}"
      >
        ${escapeHtml(cat)}
      </button>
    `
    )
    .join("");

  const q = state.catalogFilter.trim().toLowerCase();
  const filtered = products.filter((p) => {
    const matchesCat = state.selectedCategory === "All" || (p.category || "General") === state.selectedCategory;
    const matchesQuery =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.barcode.toLowerCase().includes(q) ||
      (p.category || "").toLowerCase().includes(q);
    return matchesCat && matchesQuery;
  });

  if (!filtered.length) {
    $("catalogGrid").innerHTML = `
      <div class="empty-state">
        <strong>No matching products</strong>
        <span>Try clearing your search or category filter.</span>
      </div>
    `;
    return;
  }

  const grouped = filtered.reduce((acc, product) => {
    const cat = product.category || "General";
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(product);
    return acc;
  }, {});

  $("catalogGrid").innerHTML = Object.entries(grouped)
    .map(
      ([category, items]) => `
      <section class="menu-section">
        <div class="menu-section-head">
          <h3 class="menu-section-title">${escapeHtml(category)}</h3>
          <span class="menu-section-count">${items.length} ${items.length === 1 ? "item" : "items"}</span>
        </div>
        <ul class="menu-list">
          ${items
            .map(
              (p) => `
            <li class="menu-row" title="Barcode: ${escapeHtml(p.barcode)}">
              <span class="menu-name">${escapeHtml(p.name)}</span>
              <span class="menu-dots" aria-hidden="true"></span>
              <span class="menu-price">${money(p.price)}</span>
              <button
                type="button"
                class="menu-delete-btn"
                data-catalog-delete="${escapeHtml(p.barcode)}"
                title="Remove ${escapeHtml(p.name)} from menu"
                aria-label="Remove ${escapeHtml(p.name)} from menu"
              >&times;</button>
            </li>
          `
            )
            .join("")}
        </ul>
      </section>
    `
    )
    .join("");
}

/* ---------------- Data Fetching & SSE ---------------- */

async function refreshCart({ silent = false } = {}) {
  try {
    const data = await api("/cart");
    renderCart(data);
    return true;
  } catch (err) {
    if (!silent) {
      setNotice(err.message, "error");
    }
    return false;
  }
}

async function loadProducts() {
  try {
    const data = await api("/products");
    state.products = data.products || [];
    renderCatalog();
  } catch {
    $("quickScanWrap").hidden = true;
  }
}

function connectSSE() {
  if (state.offlineMode || typeof EventSource === "undefined") {
    return;
  }

  if (state.sse) {
    state.sse.close();
  }

  const sse = new EventSource(`${state.apiBase}/events`);
  state.sse = sse;

  sse.addEventListener("connected", () => {
    $("streamBadge").textContent = "SSE";
    $("sidebarSyncMeta").textContent = "Real-time SSE connected";
    $("hardwareSseStatus").textContent = "Connected (GET /api/events)";
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  });

  sse.addEventListener("cart_updated", (event) => {
    try {
      const payload = JSON.parse(event.data);
      if (payload.event?.barcode) {
        state.lastHighlightedBarcode = payload.event.barcode;
      }
      renderCart(payload);
    } catch {
      refreshCart({ silent: true });
    }
  });

  sse.addEventListener("catalog_updated", () => {
    loadProducts();
  });

  sse.onerror = () => {
    $("streamBadge").textContent = "POLL";
    $("sidebarSyncMeta").textContent = "Polling every 4s";
    $("hardwareSseStatus").textContent = "Fallback polling active";
    startFallbackPolling();
  };
}

function startFallbackPolling() {
  if (state.pollTimer) return;
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      refreshCart({ silent: true });
    }
  }, 4000);
}

/* ---------------- Actions ---------------- */

async function scanBarcode(barcode) {
  const code = String(barcode || "").trim();
  if (!code) return;

  try {
    state.lastHighlightedBarcode = code;
    const data = await api("/scan", {
      method: "POST",
      body: JSON.stringify({ barcode: code }),
    });
    renderCart(data);
    setNotice(data.message, "success");
    showToast(data.message, "info");
  } catch (err) {
    const level = err.status === 409 ? "warning" : "error";
    setNotice(err.message, level);
    showToast(err.message, level);
  }
}

async function saveBudget(value) {
  try {
    const data = await api("/cart/budget", {
      method: "PATCH",
      body: JSON.stringify({ budget: Number(value) }),
    });
    renderCart(data);
    setNotice("Shopping budget updated.", "success");
    showToast("Shopping budget updated.", "info");
  } catch (err) {
    setNotice(err.message, "error");
    showToast(err.message, "error");
  }
}

async function fixRemainingBudget(value) {
  const raw = String(value ?? "").trim();
  const num = Number(raw);
  if (!raw || !Number.isFinite(num) || num < 0) {
    const msg = "Enter a valid remaining budget (0 or more).";
    setNotice(msg, "error");
    showToast(msg, "error");
    return;
  }

  try {
    let data;
    try {
      data = await api("/cart/remaining-budget", {
        method: "PATCH",
        body: JSON.stringify({ remaining: num }),
      });
    } catch (err) {
      if (err.status !== 404) throw err;
      // Fallback if server hasn't been restarted since adding /api/cart/remaining-budget
      const latestCart = state.cartData || (await api("/cart"));
      const currentTotal = Number(latestCart.summary?.total || 0);
      const targetBudget = Number((currentTotal + num).toFixed(2));
      data = await api("/cart/budget", {
        method: "PATCH",
        body: JSON.stringify({ budget: targetBudget }),
      });
    }

    $("inlineRemainingEditor").hidden = true;
    renderCart(data);
    const msg = data.message || `Remaining budget fixed to ${money(num)}.`;
    setNotice(msg, "success");
    showToast(msg, "info");
  } catch (err) {
    setNotice(err.message, "error");
    showToast(err.message, "error");
  }
}

/* ---------------- Modals & Receipt ---------------- */

function openModal(id) {
  const modal = $(id);
  modal.hidden = false;
  modal.setAttribute("aria-hidden", "false");
}

function closeModal(id) {
  const modal = $(id);
  modal.hidden = true;
  modal.setAttribute("aria-hidden", "true");
}

function openConfirmModal(title, message, onConfirm) {
  $("confirmTitle").textContent = title;
  $("confirmMessage").textContent = message;
  state.confirmAction = onConfirm;
  openModal("confirmModal");
}

function openReceiptModal() {
  const data = state.cartData;
  if (!data) return;

  const { cart, summary } = data;
  $("receiptCartId").textContent = cart.cartId;
  $("receiptTime").textContent = new Date().toLocaleString();
  $("receiptChannel").textContent = state.selectedPaymentMethod;
  $("receiptSubtotal").textContent = money(summary.subtotal);
  $("receiptTax").textContent = money(summary.tax);
  $("receiptTotal").textContent = money(summary.total);

  if (!cart.items.length) {
    $("receiptItems").innerHTML = `<div class="receipt-item"><span>No items in cart</span><span>${money(0)}</span></div>`;
  } else {
    $("receiptItems").innerHTML = cart.items
      .map(
        (item) => `
        <div class="receipt-item">
          <span>${escapeHtml(item.name)} &times; ${item.quantity}</span>
          <span>${money(item.price * item.quantity)}</span>
        </div>
      `
      )
      .join("");
  }

  openModal("receiptModal");
}

function exportCartCsv() {
  const data = state.cartData;
  if (!data || !data.cart.items.length) {
    showToast("Cart is empty — nothing to export.", "warning");
    return;
  }

  const header = ["Product", "Barcode", "Unit Price (INR)", "Quantity", "Tax Rate (%)", "Line Total (INR)"];
  const rows = data.cart.items.map((item) => [
    `"${String(item.name).replace(/"/g, '""')}"`,
    item.barcode,
    item.price.toFixed(2),
    item.quantity,
    (item.taxRate || 0).toFixed(2),
    (item.price * item.quantity).toFixed(2),
  ]);

  const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${data.cart.cartId}-receipt.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showToast("Exported cart CSV.", "info");
}

/* ---------------- View Switching & Hardware Snippets ---------------- */

function switchView(viewName) {
  if (!VIEW_META[viewName]) return;

  document.querySelectorAll(".view-section").forEach((section) => {
    section.classList.toggle("active", section.id === `view-${viewName}`);
  });

  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === viewName);
  });

  $("pageTitle").textContent = VIEW_META[viewName].title;
  $("pageSubtitle").textContent = VIEW_META[viewName].subtitle;
}

function updateCodeSnippet(mode) {
  state.activeSnippet = mode;
  const origin =
    state.apiBase.startsWith("http")
      ? state.apiBase.replace(/\/api$/, "")
      : window.location.protocol === "file:"
        ? "http://localhost:5000"
        : window.location.origin;

  document.querySelectorAll(".snippet-tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.snippet === mode);
  });

  if (mode === "json") {
    $("samplePayload").textContent = `{\n  "barcode": "890100000001"\n}`;
  } else if (mode === "curl") {
    $("samplePayload").textContent = `curl -X POST ${origin}/api/scan \\\n  -H "Content-Type: application/json" \\\n  -d '{"barcode":"890100000001"}'`;
  } else {
    $("samplePayload").textContent = `HTTPClient http;\nhttp.begin("${origin}/api/scan");\nhttp.addHeader("Content-Type", "application/json");\nint code = http.POST("{\\"barcode\\":\\"890100000001\\"}");\nhttp.end();`;
  }
}

/* ---------------- Event Listeners ---------------- */

document.querySelectorAll("[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});

$("scanForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("barcode");
  const code = input.value.trim();
  if (!code) return;

  await scanBarcode(code);
  input.value = "";
  input.focus();
});

$("quickChips").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-quick-scan]");
  if (!btn) return;
  await scanBarcode(btn.dataset.quickScan);
  $("barcode").focus();
});

$("cartSearch").addEventListener("input", (e) => {
  state.cartFilter = e.target.value;
  if (state.cartData) renderCart(state.cartData);
});

$("catalogSearch").addEventListener("input", (e) => {
  state.catalogFilter = e.target.value;
  renderCatalog();
});

$("categoryPills").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-category]");
  if (!btn) return;
  state.selectedCategory = btn.dataset.category;
  renderCatalog();
});

$("catalogGrid").addEventListener("click", async (e) => {
  const delBtn = e.target.closest("[data-catalog-delete]");
  if (!delBtn) return;

  const barcode = delBtn.dataset.catalogDelete;
  const prod = state.products.find((p) => p.barcode === barcode);
  openConfirmModal(
    "Remove Menu Item",
    `Remove "${prod ? prod.name : barcode}" from the product menu?`,
    async () => {
      try {
        const res = await api(`/products/${encodeURIComponent(barcode)}`, { method: "DELETE" });
        showToast(res.message, "info");
        await loadProducts();
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  );
});

// Removal workflow
$("rows").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-remove]");
  if (!btn) return;

  try {
    const data = await api("/cart/remove/request", {
      method: "POST",
      body: JSON.stringify({ barcode: btn.dataset.remove }),
    });
    renderCart(data);
    setNotice(`${data.message} Scan the same barcode again.`, "warning");
    showToast("Scan the same barcode again to verify removal.", "warning");
    $("barcode").focus();
  } catch (err) {
    setNotice(err.message, "error");
    showToast(err.message, "error");
  }
});

$("cancelRemovalBtn").addEventListener("click", async () => {
  try {
    const data = await api("/cart/remove/cancel", { method: "POST" });
    renderCart(data);
    setNotice(data.message, "info");
    $("barcode").focus();
  } catch (err) {
    setNotice(err.message, "error");
  }
});

$("clearCartBtn").addEventListener("click", () => {
  openConfirmModal(
    "Clear Shopping Cart",
    "This will remove all items from the active trolley session and reset any pending removal.",
    async () => {
      try {
        const data = await api("/cart/clear", { method: "POST" });
        renderCart(data);
        setNotice("Cart cleared for a new shopping session.", "info");
        showToast("Cart cleared.", "info");
      } catch (err) {
        showToast(err.message, "error");
      }
    }
  );
});

// Budget controls
$("save").addEventListener("click", () => saveBudget($("budget").value));

$("budget").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    saveBudget($("budget").value);
  }
});

document.querySelectorAll("[data-preset]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $("budget").value = btn.dataset.preset;
    saveBudget(btn.dataset.preset);
  });
});

// Fix Remaining Budget controls (inline KPI & Budget panel)
$("fixRemainingTrigger").addEventListener("click", () => {
  const editor = $("inlineRemainingEditor");
  const isOpening = editor.hidden;
  editor.hidden = !isOpening;
  if (isOpening) {
    const currentRem = state.cartData ? Math.max(0, state.cartData.summary.remaining) : 1000;
    $("inlineRemainingInput").value = Number(currentRem.toFixed(2));
    $("inlineRemainingInput").focus();
    $("inlineRemainingInput").select();
  }
});

$("inlineRemainingCancel").addEventListener("click", () => {
  $("inlineRemainingEditor").hidden = true;
});

$("inlineRemainingSave").addEventListener("click", () => {
  fixRemainingBudget($("inlineRemainingInput").value);
});

$("inlineRemainingInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    fixRemainingBudget($("inlineRemainingInput").value);
  }
});

$("fixRemainingBtn").addEventListener("click", () => {
  fixRemainingBudget($("remainingBudgetInput").value);
});

$("remainingBudgetInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    fixRemainingBudget($("remainingBudgetInput").value);
  }
});

function openUpiQrModal() {
  const payable = state.cartData ? money(state.cartData.summary.total) : money(0);
  const cartId = state.cartData ? state.cartData.cart.cartId : "CART-001";
  $("upiModalAmount").textContent = payable;
  $("upiModalCartId").textContent = cartId;
  openModal("upiModal");
}

function updatePaymentChannelUI() {
  const isUpi = state.selectedPaymentMethod === "UPI";
  $("upiQrBox").hidden = !isUpi;
}

function openPaymentCameraCheck() {
  const total = state.cartData ? Number(state.cartData.summary.total || 0) : 0;
  const cartId = state.cartData ? state.cartData.cart.cartId : "CART-001";
  const itemCount = state.cartData ? Number(state.cartData.summary.itemCount || 0) : 0;

  localStorage.setItem(
    "smartcart-pending-payment",
    JSON.stringify({ amount: total, cartId, itemCount, createdAt: new Date().toISOString() })
  );

  const query = new URLSearchParams({
    amount: total.toFixed(2),
    cartId,
    items: String(itemCount),
  });
  window.location.href = `touch%20payment-camera.html?${query.toString()}`;
}

function applyVerificationStatus() {
  try {
    const raw = localStorage.getItem("smartcart-payment-verification");
    if (!raw) return;
    const record = JSON.parse(raw);
    const currentTotal = state.cartData ? Number(state.cartData.summary.total || 0) : 0;
    const currentCartId = state.cartData ? state.cartData.cart.cartId : "CART-001";

    if (
      record.status === "verified" &&
      record.cartId === currentCartId &&
      Math.abs(Number(record.expectedAmount) - currentTotal) < 0.01
    ) {
      const time = new Date(record.verifiedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const msg = `GPay payment verified via camera (${money(record.paidAmount)}) at ${time}.`;
      $("paymentMsg").textContent = msg;
      $("paymentMsg").className = "notice success";
      if (new URLSearchParams(window.location.search).get("verified") === "1") {
        showToast(msg, "info");
      }
    }
  } catch {
    // Ignore invalid verification cache
  }
}

// Payment channel & checkout
document.querySelectorAll(".pay-method").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.selectedPaymentMethod = btn.dataset.method;
    document.querySelectorAll(".pay-method").forEach((el) => {
      el.classList.toggle("active", el === btn);
    });
    updatePaymentChannelUI();

    if (state.selectedPaymentMethod === "UPI") {
      openUpiQrModal();
      $("paymentMsg").textContent = "Scan the UPI QR code to pay. Backend provider verification is required before live confirmation.";
      $("paymentMsg").className = "notice info";
    } else {
      $("paymentMsg").textContent = `Selected channel: ${state.selectedPaymentMethod}. Backend provider verification is required before live capture.`;
      $("paymentMsg").className = "notice info";
    }
  });
});

$("openUpiModalBtn").addEventListener("click", openUpiQrModal);
$("upiPaidBtn").addEventListener("click", openPaymentCameraCheck);
$("upiInlinePaidBtn").addEventListener("click", openPaymentCameraCheck);

$("checkout").addEventListener("click", async () => {
  $("payment").scrollIntoView({ behavior: "smooth", block: "nearest" });
  updatePaymentChannelUI();
  if (state.selectedPaymentMethod === "UPI") {
    openUpiQrModal();
  }

  const msgEl = $("paymentMsg");
  try {
    await api("/payment/create", {
      method: "POST",
      body: JSON.stringify({ method: state.selectedPaymentMethod }),
    });
  } catch (err) {
    const payable = state.cartData ? money(state.cartData.summary.total) : money(0);
    msgEl.textContent = `${state.selectedPaymentMethod} (${payable}): ${err.message}`;
    msgEl.className = "notice warning";
  }
});

// Product Modal
function openAddProductModal() {
  $("productForm").reset();
  $("prodCategory").value = "General";
  $("prodTax").value = "0";
  openModal("productModal");
  $("prodBarcode").focus();
}

$("openProductModalBtn").addEventListener("click", openAddProductModal);
$("sidebarAddProductBtn").addEventListener("click", openAddProductModal);

$("seedCatalogBtn").addEventListener("click", async () => {
  try {
    const res = await api("/products/seed", { method: "POST" });
    state.products = res.products || [];
    renderCatalog();
    showToast(res.message, "info");
  } catch (err) {
    if (err.status === 404) {
      showToast("Restart the Node server (npm start) to load the updated catalog routes.", "warning");
    } else {
      showToast(err.message, "error");
    }
  }
});

$("productForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const res = await api("/products", {
      method: "POST",
      body: JSON.stringify({
        barcode: $("prodBarcode").value.trim(),
        name: $("prodName").value.trim(),
        category: $("prodCategory").value.trim() || "General",
        price: Number($("prodPrice").value),
        taxRate: Number($("prodTax").value || 0),
      }),
    });
    closeModal("productModal");
    showToast(res.message, "info");
    await loadProducts();
  } catch (err) {
    showToast(err.message, "error");
  }
});

// Receipt & CSV
$("receiptBtn").addEventListener("click", openReceiptModal);
$("sidebarReceiptBtn").addEventListener("click", openReceiptModal);
$("summaryReceiptBtn").addEventListener("click", openReceiptModal);
$("printReceiptBtn").addEventListener("click", () => window.print());
$("exportCsvBtn").addEventListener("click", exportCartCsv);
$("receiptCsvBtn").addEventListener("click", exportCartCsv);

// Confirm Modal
$("confirmOkBtn").addEventListener("click", async () => {
  const action = state.confirmAction;
  state.confirmAction = null;
  closeModal("confirmModal");
  if (typeof action === "function") {
    await action();
  }
});

document.querySelectorAll("[data-close-modal]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
});

document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) {
      closeModal(backdrop.id);
    }
  });
});

// Hardware snippets & copy
document.querySelectorAll(".snippet-tab").forEach((tab) => {
  tab.addEventListener("click", () => updateCodeSnippet(tab.dataset.snippet));
});

$("copyPayloadBtn").addEventListener("click", async () => {
  const payload = $("samplePayload").textContent;
  try {
    await navigator.clipboard.writeText(payload);
    $("copyPayloadBtn").textContent = "Copied";
    setTimeout(() => {
      $("copyPayloadBtn").textContent = "Copy";
    }, 1500);
  } catch {
    showToast("Copy failed — please copy manually.", "warning");
  }
});

async function connectAndBootstrap() {
  const health = await detectBackend();
  if (health) {
    if (health.database === "connected") {
      setConnectionStatus("ok", "Backend & database connected", "Connected (MongoDB)");
    } else {
      setConnectionStatus("warn", "Backend connected · DB offline", "Disconnected");
    }
    await Promise.all([refreshCart(), loadProducts()]);
    connectSSE();
    updateCodeSnippet(state.activeSnippet);
    applyVerificationStatus();
    return true;
  }

  setConnectionStatus("warn", "Demo mode · Backend offline", "Offline (LocalStorage)");
  $("streamBadge").textContent = "DEMO";
  $("sidebarSyncMeta").textContent = "Local demo storage active";
  $("hardwareSseStatus").textContent = "Offline demo mode";
  await Promise.all([refreshCart(), loadProducts()]);
  setNotice(
    "Backend server not detected — running in local demo mode. Start 'npm start' with MongoDB to sync with hardware.",
    "warning"
  );
  updateCodeSnippet(state.activeSnippet);
  applyVerificationStatus();
  return false;
}

// Manual Sync
$("refreshBtn").addEventListener("click", async () => {
  const online = await connectAndBootstrap();
  if (online) {
    setNotice("Cart synchronized with backend server.", "info");
    showToast("Connected & synchronized.", "info");
  } else {
    showToast("Backend still offline — using local demo mode.", "warning");
  }
});

// Keyboard shortcuts (/ focuses barcode, Escape closes modals)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    ["productModal", "receiptModal", "upiModal", "confirmModal"].forEach((id) => {
      if (!$(id).hidden) closeModal(id);
    });
    return;
  }

  const tag = document.activeElement?.tagName;
  if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") {
    e.preventDefault();
    switchView("cart");
    $("barcode").focus();
  }
});

// Bootstrap
initTheme();
updatePaymentChannelUI();
updateCodeSnippet("json");
connectAndBootstrap();
