// PM2 process file for the DigitalOcean Droplet:  pm2 start ecosystem.config.cjs
// BigStocks processes read the .env file in this folder (never committed).
const benzingaSqlitePath = process.env.BENZINGA_SQLITE_PATH;

module.exports = {
  apps: [
    // {
    //   name: "bigstocks-site",
    //   script: "node_modules/next/dist/bin/next",
    //   args: "start -p 3001 -H 127.0.0.1", // only Nginx talks to it. Port 3001, so the old site can keep 3000 until the switch-over
    //   env: { NODE_ENV: "production" },
    //   max_memory_restart: "700M",
    // },
    {
      name: "bigstocks-new",
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3169 -H 127.0.0.1",
      env: { NODE_ENV: "production" },
      max_memory_restart: "700M",
    },
    {
      // The always-on worker: SEC filings, press releases, summaries, alert emails, nightly health checks.
      name: "bigstocks-worker",
      script: "node_modules/tsx/dist/cli.mjs",
      args: "scripts/worker.ts",
      env: { NODE_ENV: "production" },
      kill_timeout: 30000, // let it finish the email batch it is sending
      max_memory_restart: "700M",
      exp_backoff_restart_delay: 2000,
    },
    {
      name: "bigstocks-benzinga-worker",
      script: "node_modules/tsx/dist/cli.mjs",
      args: "scripts/benzinga-worker.ts",
      env: { NODE_ENV: "production" },
      kill_timeout: 30000,
      max_memory_restart: "700M",
      exp_backoff_restart_delay: 2000,
    },
    // Keep the SQLite sync out of normal deployments.
    ...(benzingaSqlitePath ? [{
      name: "bigstocks-benzinga-sqlite-import",
      cwd: __dirname,
      script: "node_modules/tsx/dist/cli.mjs",
      args: "scripts/import-benzinga-sqlite.ts --yes --watch",
      env: { NODE_ENV: "production", BENZINGA_SQLITE_PATH: benzingaSqlitePath },
      kill_timeout: 30000,
      exp_backoff_restart_delay: 2000,
    }] : []),
    {
      // Umami analytics tracker
      name: "bigstocks-analytics",
      cwd: require("node:path").join(__dirname, "vendor/umami"),
      script: "npx",
      args: "--yes pnpm@12.3.4 run start:env",
      interpreter: "none",
      env: { NODE_ENV: "production" },
      kill_timeout: 30000,
      max_memory_restart: "700M",
      exp_backoff_restart_delay: 2000,
    }
  ],
};
