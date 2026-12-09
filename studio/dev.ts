// Explicit opt-in, never enable the bootstrap account in production or on Vercel.
if(process.env.NODE_ENV==='production'||process.env.VERCEL)throw Error('The local studio launcher is development-only.');
process.env.STUDIO_LOCAL='1';
await import('../server.ts');
export {};