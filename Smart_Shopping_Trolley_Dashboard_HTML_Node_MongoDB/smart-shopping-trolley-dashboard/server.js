require("dotenv").config();

const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 5000;
const CART_ID = process.env.CART_ID || "CART-001";
const MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/smart_trolley";

const productSchema = new mongoose.Schema({
  barcode: { type: String, unique: true, required: true, trim: true },
  name: { type: String, required: true, trim: true },
  price: { type: Number, required: true, min: 0 },
  taxRate: { type: Number, default: 0, min: 0, max: 100 },
  category: { type: String, default: "General", trim: true },
});

const cartSchema = new mongoose.Schema(
  {
    cartId: { type: String, unique: true, required: true },
    budget: { type: Number, default: 1000, min: 0 },
    items: [
      {
        barcode: String,
        name: String,
        price: Number,
        quantity: Number,
        taxRate: Number,
      },
    ],
    pendingRemoval: {
      barcode: String,
      requestedAt: Date,
    },
  },
  { timestamps: true }
);

const Product = mongoose.model("Product", productSchema);
const Cart = mongoose.model("Cart", cartSchema);

const DEMO_PRODUCTS = [
  ["890100000001", "Rice Bag", 250, "Staples", 0],
  ["890100000002", "Milk", 30, "Dairy", 0],
  ["890100000003", "Bread", 40, "Bakery", 0],
  ["890100000004", "Soap", 55, "Personal Care", 0],
  ["890100000005", "Biscuit", 20, "Snacks", 0],
  ["890100000006", "Cooking Oil", 150, "Staples", 0],
  ["890100000007", "Whole Wheat Flour (5kg)", 240, "Staples", 0],
  ["890100000008", "Toor Dal (1kg)", 165, "Staples", 0],
  ["890100000009", "Paneer (200g)", 95, "Dairy", 5],
  ["890100000010", "Butter (100g)", 58, "Dairy", 12],
  ["890100000011", "Greek Yogurt", 65, "Dairy", 5],
  ["890100000012", "Multigrain Loaf", 60, "Bakery", 0],
  ["890100000013", "Green Tea (25 bags)", 145, "Beverages", 5],
  ["890100000014", "Filter Coffee (200g)", 190, "Beverages", 5],
  ["890100000015", "Cold Brew Can", 85, "Beverages", 12],
  ["890100000016", "Roasted Almonds (200g)", 260, "Snacks", 12],
  ["890100000017", "Dark Chocolate Bar", 110, "Snacks", 18],
  ["890100000018", "Fresh Apples (1kg)", 180, "Produce", 0],
  ["890100000019", "Shampoo (340ml)", 230, "Personal Care", 18],
  ["890100000020", "Dishwash Liquid (500ml)", 115, "Household", 18],
];

async function seedDefaultCatalog() {
  const operations = DEMO_PRODUCTS.map(([barcode, name, price, category, taxRate]) => ({
    updateOne: {
      filter: { barcode },
      update: { $setOnInsert: { barcode, name, price, category, taxRate } },
      upsert: true,
    },
  }));
  return Product.bulkWrite(operations);
}

const sseClients = new Set();
const activityLog = [];

function recordActivity(type, message, barcode = "") {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    message,
    barcode,
    timestamp: new Date().toISOString(),
  };
  activityLog.unshift(entry);
  if (activityLog.length > 20) {
    activityLog.length = 20;
  }
  return entry;
}

function calculateTotals(cart) {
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

function broadcastCartUpdate(cart, eventEntry = null) {
  if (!sseClients.size) return;
  const payload = JSON.stringify({
    cart,
    summary: calculateTotals(cart),
    activity: activityLog,
    event: eventEntry,
  });
  for (const res of sseClients) {
    res.write(`event: cart_updated\ndata: ${payload}\n\n`);
  }
}

function broadcastCatalogUpdate() {
  if (!sseClients.size) return;
  for (const res of sseClients) {
    res.write(`event: catalog_updated\ndata: {}\n\n`);
  }
}

async function getOrCreateCart() {
  const existing = await Cart.findOne({ cartId: CART_ID });
  return existing || Cart.create({ cartId: CART_ID, items: [] });
}

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    cartId: CART_ID,
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

app.get("/api/events", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ cartId: CART_ID })}\n\n`);
  sseClients.add(res);

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 25000);

  req.on("close", () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

app.get("/api/products", async (req, res) => {
  try {
    const products = await Product.find({}, "barcode name price taxRate category").sort({ barcode: 1 });
    res.json({ products });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/products", async (req, res) => {
  try {
    const barcode = String(req.body.barcode || "").trim();
    const name = String(req.body.name || "").trim();
    const price = Number(req.body.price);
    const taxRate = Number(req.body.taxRate ?? 0);
    const category = String(req.body.category || "General").trim() || "General";

    if (!barcode || !name) {
      return res.status(400).json({ message: "Barcode and product name are required" });
    }
    if (!Number.isFinite(price) || price < 0) {
      return res.status(400).json({ message: "Enter a valid non-negative price" });
    }
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      return res.status(400).json({ message: "Tax rate must be between 0 and 100" });
    }

    const product = await Product.findOneAndUpdate(
      { barcode },
      { barcode, name, price, taxRate, category },
      { new: true, upsert: true, runValidators: true }
    );

    recordActivity("catalog", `Saved product ${product.name}`, product.barcode);
    broadcastCatalogUpdate();
    res.status(201).json({ message: `${product.name} saved to catalog`, product });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/products/seed", async (req, res) => {
  try {
    const result = await seedDefaultCatalog();
    const added = result.upsertedCount || 0;
    const products = await Product.find({}, "barcode name price taxRate category").sort({ barcode: 1 });
    recordActivity("catalog", added ? `Added ${added} catalog items` : "Verified default catalog");
    broadcastCatalogUpdate();
    res.json({
      message: added
        ? `Added ${added} sample catalog items.`
        : "All sample catalog items are already present.",
      added,
      products,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete("/api/products/:barcode", async (req, res) => {
  try {
    const barcode = String(req.params.barcode || "").trim();
    const deleted = await Product.findOneAndDelete({ barcode });
    if (!deleted) {
      return res.status(404).json({ message: "Product not found" });
    }
    recordActivity("catalog", `Removed ${deleted.name} from catalog`, deleted.barcode);
    broadcastCatalogUpdate();
    res.json({ message: `${deleted.name} deleted from catalog` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.get("/api/cart", async (req, res) => {
  try {
    const cart = await getOrCreateCart();
    res.json({ cart, summary: calculateTotals(cart), activity: activityLog });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.patch("/api/cart/budget", async (req, res) => {
  try {
    const budget = Number(req.body.budget);
    if (!Number.isFinite(budget) || budget < 0) {
      return res.status(400).json({ message: "Enter a valid budget" });
    }
    const cart = await getOrCreateCart();
    cart.budget = budget;
    await cart.save();

    const eventEntry = recordActivity("budget", `Budget set to ₹${budget.toFixed(2)}`);
    broadcastCartUpdate(cart, eventEntry);
    res.json({ cart, summary: calculateTotals(cart), activity: activityLog });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.patch("/api/cart/remaining-budget", async (req, res) => {
  try {
    const remaining = Number(req.body.remaining);
    if (!Number.isFinite(remaining) || remaining < 0) {
      return res.status(400).json({ message: "Enter a valid remaining budget (0 or more)" });
    }
    const cart = await getOrCreateCart();
    const { total } = calculateTotals(cart);
    cart.budget = Number((total + remaining).toFixed(2));
    await cart.save();

    const eventEntry = recordActivity(
      "budget",
      `Remaining budget fixed to ₹${remaining.toFixed(2)} (Total ₹${cart.budget.toFixed(2)})`
    );
    broadcastCartUpdate(cart, eventEntry);
    res.json({
      message: `Remaining budget fixed to ₹${remaining.toFixed(2)}`,
      cart,
      summary: calculateTotals(cart),
      activity: activityLog,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/cart/clear", async (req, res) => {
  try {
    const cart = await getOrCreateCart();
    cart.items = [];
    cart.pendingRemoval = undefined;
    await cart.save();

    const eventEntry = recordActivity("clear", "Cleared cart for new session");
    broadcastCartUpdate(cart, eventEntry);
    res.json({ message: "Cart cleared", cart, summary: calculateTotals(cart), activity: activityLog });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/scan", async (req, res) => {
  try {
    const code = String(req.body.barcode || "").trim();
    if (!code) {
      return res.status(400).json({ message: "Barcode is required" });
    }

    const cart = await getOrCreateCart();

    // When a removal is pending, the next scan must match that item's barcode to confirm.
    if (cart.pendingRemoval && cart.pendingRemoval.barcode) {
      if (code !== cart.pendingRemoval.barcode) {
        recordActivity("warning", `Removal scan mismatch (${code})`, code);
        return res.status(409).json({ message: "Barcode mismatch. Cart unchanged." });
      }

      const index = cart.items.findIndex((item) => item.barcode === code);
      if (index < 0) {
        cart.pendingRemoval = undefined;
        await cart.save();
        return res.status(404).json({ message: "Item no longer in cart" });
      }

      const itemName = cart.items[index].name;
      if (cart.items[index].quantity > 1) {
        cart.items[index].quantity -= 1;
      } else {
        cart.items.splice(index, 1);
      }

      cart.pendingRemoval = undefined;
      await cart.save();

      const eventEntry = recordActivity("remove", `Verified removal of ${itemName}`, code);
      broadcastCartUpdate(cart, eventEntry);
      return res.json({
        message: "Removal verified and cart updated",
        cart,
        summary: calculateTotals(cart),
        activity: activityLog,
      });
    }

    const product = await Product.findOne({ barcode: code });
    if (!product) {
      recordActivity("error", `Unknown barcode scanned (${code})`, code);
      return res.status(404).json({ message: "Product barcode not found" });
    }

    const existingItem = cart.items.find((item) => item.barcode === code);
    if (existingItem) {
      existingItem.quantity += 1;
    } else {
      cart.items.push({
        barcode: product.barcode,
        name: product.name,
        price: product.price,
        taxRate: product.taxRate || 0,
        quantity: 1,
      });
    }

    await cart.save();
    const eventEntry = recordActivity("scan", `Added ${product.name} (₹${product.price})`, code);
    broadcastCartUpdate(cart, eventEntry);

    res.json({
      message: `${product.name} added to cart`,
      cart,
      summary: calculateTotals(cart),
      activity: activityLog,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/cart/remove/request", async (req, res) => {
  try {
    const cart = await getOrCreateCart();
    const code = String(req.body.barcode || "");
    const targetItem = cart.items.find((item) => item.barcode === code);
    if (!targetItem) {
      return res.status(404).json({ message: "Item not in cart" });
    }

    cart.pendingRemoval = { barcode: code, requestedAt: new Date() };
    await cart.save();

    const eventEntry = recordActivity("warning", `Awaiting scan to remove ${targetItem.name}`, code);
    broadcastCartUpdate(cart, eventEntry);
    res.json({
      message: "Please scan this item's barcode again to confirm removal.",
      cart,
      summary: calculateTotals(cart),
      activity: activityLog,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/cart/remove/cancel", async (req, res) => {
  try {
    const cart = await getOrCreateCart();
    cart.pendingRemoval = undefined;
    await cart.save();

    const eventEntry = recordActivity("info", "Cancelled pending removal");
    broadcastCartUpdate(cart, eventEntry);
    res.json({
      message: "Removal request cancelled.",
      cart,
      summary: calculateTotals(cart),
      activity: activityLog,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post("/api/payment/create", async (req, res) => {
  try {
    const cart = await getOrCreateCart();
    res.status(501).json({
      message:
        "Payment gateway is not configured. Integrate and verify a real provider server-side before accepting payments.",
      amount: calculateTotals(cart).total,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

async function start() {
  try {
    await mongoose.connect(MONGODB_URI);
    await seedDefaultCatalog();
    await getOrCreateCart();
    app.listen(PORT, () => console.log(`Open http://localhost:${PORT}`));
  } catch (err) {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  }
}

start();
