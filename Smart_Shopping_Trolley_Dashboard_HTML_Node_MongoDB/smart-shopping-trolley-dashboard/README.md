# Smart Shopping Trolley Dashboard

Frontend: HTML, CSS and vanilla JavaScript. Backend: Node.js + Express. Database: MongoDB.

## Run
1. Install Node.js 18+ and MongoDB.
2. Extract this folder and run `npm install`.
3. Copy `.env.example` to `.env` and update the MongoDB URI if needed.
4. Start MongoDB, then run `npm start`.
5. Open http://localhost:5000.

The first run inserts six demo products:
- 890100000001 Rice Bag ₹250
- 890100000002 Milk ₹30
- 890100000003 Bread ₹40
- 890100000004 Soap ₹55
- 890100000005 Biscuit ₹20
- 890100000006 Cooking Oil ₹150

## ESP32 endpoint
POST `http://YOUR_SERVER_IP:5000/api/scan` with JSON:
`{"barcode":"890100000001"}`

Use the computer's LAN IP instead of localhost when the ESP32 is on the same Wi-Fi network.

## Removal workflow
Click Remove beside an item, then scan that exact barcode again using the trolley scanner. The backend validates the pending barcode before changing the cart.

## Important
- One cart is configured using CART_ID.
- Tax defaults to 0% until product tax rates are configured.
- Payment is intentionally a placeholder. The backend payment endpoint does not accept or confirm real payments. Integrate a real provider and verify payment server-side.
- Add authentication, device authorization, HTTPS, request validation and restricted CORS before deployment.
