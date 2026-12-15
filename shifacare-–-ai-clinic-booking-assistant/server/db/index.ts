import { SqliteDatabaseAdapter } from './sqliteAdapter.ts';
import { SupabaseDatabaseAdapter } from './supabaseAdapter.ts';
import type { DatabaseAdapter } from './types.ts';

let cachedDb: DatabaseAdapter | null = null;

export function isSupabaseConfigured(): boolean {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  return Boolean(url && secretKey);
}

export function getDb(): DatabaseAdapter {
  if (cachedDb) return cachedDb;

  const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || '';
  const supabasePublishableKey =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    '';

  if (supabaseUrl && supabaseSecretKey) {
    cachedDb = new SupabaseDatabaseAdapter(
      supabaseUrl,
      supabaseSecretKey,
      supabasePublishableKey
    );
  } else {
    cachedDb = new SqliteDatabaseAdapter();
  }

  return cachedDb;
}

export function setDbForTesting(adapter: DatabaseAdapter | null): void {
  cachedDb = adapter;
}
