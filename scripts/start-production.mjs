// A compiled Node entry point, independent of tsx and Node's TS stripping.
process.env.NODE_ENV = 'production';
await import('../build/server.mjs');
