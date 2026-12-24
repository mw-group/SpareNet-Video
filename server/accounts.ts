// Sign-in with the shared SpareNets account system (Supabase). This file only READS from it:
// it never writes to the account system and never touches tables that belong to other products.

export interface Account { id: string; email: string; name: string; by?: string }

/**
 * Returns a checker for the sign-in token the browser got from the account system.
 * `url` and `key` are the public project address and publishable key, the same ones the browser uses.
 */
export function supabaseAccounts(url: string, key: string, fetcher: typeof fetch = fetch) {
  return async (token: string): Promise<Account | null> => {
    if (!token) return null;
    const headers = { apikey: key, authorization: `Bearer ${token}` };
    const who = await fetcher(`${url}/auth/v1/user`, { headers });
    if (!who.ok) return null;
    const user = (await who.json()) as { id?: string; email?: string; user_metadata?: { display_name?: string; full_name?: string; name?: string }; app_metadata?: { provider?: string } };
    if (!user.id || !user.email) return null;

    // The profile row is readable with the user's own token only. A suspended account may not sign in here either.
    let name = user.user_metadata?.display_name ?? user.user_metadata?.full_name ?? user.user_metadata?.name ?? '';
    const profile = await fetcher(`${url}/rest/v1/sparenet_profiles?id=eq.${encodeURIComponent(user.id)}&select=display_name,banned_at`, { headers });
    if (profile.ok) {
      const rows = (await profile.json()) as { display_name: string | null; banned_at: string | null }[];
      if (rows[0]?.banned_at) return null;
      if (rows[0]?.display_name) name = rows[0].display_name;
    }
    // The way in, as the account system names it ("email", "google", "custom:line"), kept as one plain word.
    const by = (user.app_metadata?.provider ?? '').replace(/^custom:/, '').replace(/[^a-z0-9_-]/gi, '').slice(0, 20).toLowerCase();
    return { id: user.id, email: user.email, name: name || user.email.split('@')[0], by };
  };
}
