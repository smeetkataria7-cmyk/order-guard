# Running OrderGuard locally for the demo

No internet, credentials, or deployment needed — just Node.js installed on your laptop.

## One-time setup (do this tonight, not in front of Dhruv)

1. Install Node.js if you don't have it: https://nodejs.org (LTS version, just click through the installer).
2. Download/clone this repo, or pull the latest `main` branch.
3. Open a terminal and run:

   ```
   cd order-guard/orderguard/server
   npm install
   ```

   This installs dependencies once. Takes ~30 seconds.

## Before the demo (do this right before, or the night before)

From the same `orderguard/server` folder:

```
npm start
```

You should see:

```
OrderGuard server listening on :3000
```

Leave this terminal window open and running for the whole demo.

## During the demo

Open a browser and go to:

```
http://localhost:3000
```

That's it — the app is pre-loaded with realistic sample data (orders, contacts, a 7-day message
trend, tickets, shipments). Walk through the pages in this order (also in `README.md`):

**Home → Orders → Shipments/RTO → Workflows → Inbox → AI Agent → Reports → Connect Accounts → Dev Tools**

In **Dev Tools**, you can fire a brand new simulated Shopify order live on stage and watch it
instantly show up across Orders, Inbox, and Reports — good for the "wow" moment.

## If something goes wrong

- **Terminal says "command not found: npm"** — Node.js isn't installed or your terminal needs
  restarting after install. Close and reopen the terminal.
- **Port 3000 already in use** — something else is using that port. Run `PORT=3001 npm start`
  instead, then open `http://localhost:3001`.
- **Page looks empty / no data** — the database file may have gotten deleted and reseeded empty.
  Stop the server (Ctrl+C) and run `npm start` again; it auto-seeds fresh demo data on first boot.
- **Want to reset to a clean demo state** — stop the server, delete the file
  `orderguard/server/db/orderguard.sqlite` (and any `.sqlite-*` files next to it), then run
  `npm start` again.

## Laptop sleeps / loses power mid-demo

Just rerun `npm start` from the same folder — nothing is lost, the data persists in the sqlite
file between runs.
