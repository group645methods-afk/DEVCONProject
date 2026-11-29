// Type-checking shim for the Deno globals used by supabase/functions/admin-users/index.ts.
// Only used by tsconfig.edge.json; the real types come from the Deno runtime.
declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};
